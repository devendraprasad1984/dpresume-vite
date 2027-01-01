package dev.dpras.multirepomerge

import com.intellij.icons.AllIcons
import com.intellij.openapi.ide.CopyPasteManager
import com.intellij.ide.util.PropertiesComponent
import com.intellij.openapi.Disposable
import com.intellij.openapi.actionSystem.ActionManager
import com.intellij.openapi.actionSystem.ActionPlaces
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.DefaultActionGroup
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ModalityState
import com.intellij.openapi.fileChooser.FileChooserFactory
import com.intellij.openapi.fileChooser.FileSaverDescriptor
import com.intellij.openapi.progress.ProcessCanceledException
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.DumbAwareAction
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.ComboBox
import com.intellij.openapi.ui.Splitter
import com.intellij.openapi.util.Disposer
import com.intellij.openapi.util.io.FileUtil
import com.intellij.openapi.vcs.VcsNotifier
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.ui.DocumentAdapter
import com.intellij.ui.PopupHandler
import com.intellij.ui.ScrollPaneFactory
import com.intellij.ui.SearchTextField
import com.intellij.ui.SimpleListCellRenderer
import com.intellij.ui.components.JBLabel
import com.intellij.ui.components.JBTextArea
import com.intellij.ui.table.JBTable
import com.intellij.util.ui.JBUI
import git4idea.commands.Git
import git4idea.commands.GitCommand
import git4idea.commands.GitCommandResult
import git4idea.commands.GitLineHandler
import git4idea.repo.GitRepository
import java.awt.BorderLayout
import java.awt.FlowLayout
import java.awt.Font
import java.awt.datatransfer.StringSelection
import java.awt.event.MouseAdapter
import java.awt.event.MouseEvent
import java.io.File
import java.util.concurrent.atomic.AtomicInteger
import javax.swing.JComponent
import javax.swing.JPanel
import javax.swing.ListSelectionModel
import javax.swing.event.DocumentEvent
import javax.swing.table.AbstractTableModel

private const val LOG_REPO_KEY = "dev.dpras.multirepomerge.log.repo"
private const val LOG_SCOPE_KEY = "dev.dpras.multirepomerge.log.scope"
private const val LOG_LIMIT = 2000

/**
 * The Log tab: commit history of one repository (picked from every Git repository of the project), local and/or remote
 * branches, with search, copy and patch creation. Git runs off the EDT; stale results are dropped via [generation].
 */
internal class MultiRepoLogPanel(
    private val project: Project,
    repositories: List<GitRepository>,
    parentDisposable: Disposable,
) {
    private val properties = PropertiesComponent.getInstance(project)
    private val repoBox = ComboBox<GitRepository>()
    private val scopeBox = ComboBox(LogScope.entries.toTypedArray())
    private val search = SearchTextField(false)
    private val countLabel = JBLabel()
    private val model = LogTableModel()
    private val table = JBTable(model)
    private val details = JBTextArea().apply {
        isEditable = false
        font = Font(Font.MONOSPACED, Font.PLAIN, font.size)
        border = JBUI.Borders.empty(6)
    }
    private val fileModel = javax.swing.DefaultListModel<ChangedFile>()
    private val fileList = com.intellij.ui.components.JBList(fileModel).apply {
        emptyText.text = "Select a commit to see its changed files"
        cellRenderer = SimpleListCellRenderer.create("") { it.label }
        toolTipText = "Double-click (or Enter) to open the diff in Git's configured difftool, or IntelliJ's diff viewer"
    }
    /** First parent of the commit whose files are listed. */
    private var fileParent: String = EMPTY_TREE
    private var fileCommit: LogEntry? = null
    private val generation = AtomicInteger()
    private val detailGeneration = AtomicInteger()
    @Volatile private var closed = false
    private var all: List<LogEntry> = emptyList()

    val component: JComponent
    val preferredFocusedComponent: JComponent get() = table

    init {
        Disposer.register(parentDisposable) { closed = true }
        repoBox.renderer = SimpleListCellRenderer.create("") { repo ->
            "${repo.root.name}   (${repo.currentBranch?.name ?: "detached"})   ${FileUtil.getLocationRelativeToUserHome(repo.root.presentableUrl)}"
        }
        setRepositories(repositories)
        scopeBox.selectedItem = LogScope.entries.firstOrNull { it.name == properties.getValue(LOG_SCOPE_KEY) } ?: LogScope.ALL
        repoBox.addActionListener {
            selectedRepository()?.let { properties.setValue(LOG_REPO_KEY, it.root.path) }
            reload()
        }
        scopeBox.addActionListener {
            properties.setValue(LOG_SCOPE_KEY, (scopeBox.selectedItem as LogScope).name)
            reload()
        }
        search.addDocumentListener(object : DocumentAdapter() {
            override fun textChanged(e: DocumentEvent) = applyFilter()
        })
        configureTable()
        component = createComponent()
        reload()
    }

    /** Replaces the repository list, keeping the selection when it is still there. */
    fun setRepositories(repositories: List<GitRepository>) {
        val keep = selectedRepository()?.root?.path ?: properties.getValue(LOG_REPO_KEY)
        val sorted = repositories.sortedBy { it.root.name.lowercase() }
        val listeners = repoBox.actionListeners
        listeners.forEach(repoBox::removeActionListener)
        repoBox.removeAllItems()
        sorted.forEach(repoBox::addItem)
        sorted.firstOrNull { it.root.path == keep }?.let { repoBox.selectedItem = it }
        listeners.forEach(repoBox::addActionListener)
    }

    /** Selects [repository] (if listed) and reloads. */
    fun select(repository: GitRepository?) {
        if (repository != null && repository != selectedRepository()) repoBox.selectedItem = repository else reload()
    }

    private fun selectedRepository(): GitRepository? = repoBox.selectedItem as? GitRepository

    private fun createComponent(): JComponent {
        val toolbarGroup = DefaultActionGroup(
            DumbAwareAction.create("Refresh", AllIcons.Actions.Refresh) { reload() },
            object : DumbAwareAction("Copy Hash", "Copy the full hash of the selected commits", AllIcons.Actions.Copy) {
                override fun getActionUpdateThread() = ActionUpdateThread.EDT
                override fun update(e: AnActionEvent) { e.presentation.isEnabled = selected().isNotEmpty() }
                override fun actionPerformed(e: AnActionEvent) = copyHashes(short = false)
            },
            object : DumbAwareAction("Create Patch…", "Save the selected commits as a patch file", AllIcons.Vcs.Patch) {
                override fun getActionUpdateThread() = ActionUpdateThread.EDT
                override fun update(e: AnActionEvent) { e.presentation.isEnabled = selected().isNotEmpty() }
                override fun actionPerformed(e: AnActionEvent) = createPatch(toClipboard = false)
            },
        )
        val toolbar = ActionManager.getInstance().createActionToolbar(ActionPlaces.TOOLBAR, toolbarGroup, true)
        toolbar.targetComponent = table
        val header = JPanel(FlowLayout(FlowLayout.LEFT, JBUI.scale(6), 0)).apply {
            add(JBLabel("Repository:"))
            add(repoBox)
            add(JBLabel("Show:"))
            add(scopeBox)
            add(search.apply { textEditor.columns = 24; textEditor.emptyText.text = "Search hash, author, message, branch" })
            add(toolbar.component)
            add(countLabel)
        }
        val splitter = Splitter(true, 0.65f).apply {
            firstComponent = ScrollPaneFactory.createScrollPane(table)
            secondComponent = Splitter(false, 0.35f).apply {
                firstComponent = JPanel(BorderLayout()).apply {
                    add(JBLabel("Changed files (double-click for diff)").apply { border = JBUI.Borders.empty(2, 4) }, BorderLayout.NORTH)
                    add(ScrollPaneFactory.createScrollPane(fileList), BorderLayout.CENTER)
                }
                secondComponent = ScrollPaneFactory.createScrollPane(details)
            }
        }
        return JPanel(BorderLayout(0, JBUI.scale(6))).apply {
            border = JBUI.Borders.empty(6)
            add(header, BorderLayout.NORTH)
            add(splitter, BorderLayout.CENTER)
        }
    }

    private fun configureTable() {
        table.setSelectionMode(ListSelectionModel.MULTIPLE_INTERVAL_SELECTION)
        table.setShowGrid(false)
        table.autoResizeMode = JBTable.AUTO_RESIZE_LAST_COLUMN
        listOf(80, 420, 220, 150, 110, 220).forEachIndexed { i, w -> table.columnModel.getColumn(i).preferredWidth = JBUI.scale(w) }
        table.selectionModel.addListSelectionListener { if (!it.valueIsAdjusting) showDetails() }
        PopupHandler.installPopupMenu(table, contextMenu(), "MultiRepoLogPopup")
        object : com.intellij.ui.DoubleClickListener() {
            override fun onDoubleClick(event: MouseEvent): Boolean {
                val file = fileList.selectedValue ?: return false
                openDiff(file)
                return true
            }
        }.installOn(fileList)
        fileList.addKeyListener(object : java.awt.event.KeyAdapter() {
            override fun keyPressed(e: java.awt.event.KeyEvent) {
                if (e.keyCode == java.awt.event.KeyEvent.VK_ENTER) fileList.selectedValuesList.forEach(::openDiff)
            }
        })
        table.addMouseListener(object : MouseAdapter() {
            override fun mousePressed(e: MouseEvent) {
                // Right-click on an unselected row selects it first, like other IntelliJ tables.
                val row = table.rowAtPoint(e.point)
                if (e.isPopupTrigger && row >= 0 && !table.isRowSelected(row)) table.setRowSelectionInterval(row, row)
            }
        })
    }

    private fun contextMenu(): DefaultActionGroup {
        fun item(name: String, icon: javax.swing.Icon? = null, run: () -> Unit) = object : DumbAwareAction(name, null, icon) {
            override fun getActionUpdateThread() = ActionUpdateThread.EDT
            override fun update(e: AnActionEvent) { e.presentation.isEnabled = selected().isNotEmpty() }
            override fun actionPerformed(e: AnActionEvent) = run()
        }
        return DefaultActionGroup(
            item("Copy Hash", AllIcons.Actions.Copy) { copyHashes(short = false) },
            item("Copy Short Hash") { copyHashes(short = true) },
            item("Copy Message") { copy(selected().joinToString("\n") { it.subject }) },
            item("Copy Author") { copy(selected().joinToString("\n") { "${it.authorName} <${it.authorEmail}>" }.lines().distinct().joinToString("\n")) },
            item("Copy Details") { copy(selected().joinToString("\n") { "${it.shortHash} ${it.subject} (${it.authorName}, ${it.authorDate})" }) },
            com.intellij.openapi.actionSystem.Separator.getInstance(),
            item("Create Patch…", AllIcons.Vcs.Patch) { createPatch(toClipboard = false) },
            item("Copy as Patch") { createPatch(toClipboard = true) },
        )
    }

    private fun selected(): List<LogEntry> = table.selectedRows.map { model.rows[table.convertRowIndexToModel(it)] }

    private fun copy(text: String) = CopyPasteManager.getInstance().setContents(StringSelection(text))

    private fun copyHashes(short: Boolean) = copy(selected().joinToString("\n") { if (short) it.shortHash else it.hash })

    fun reload() {
        val repository = selectedRepository() ?: run {
            all = emptyList()
            applyFilter()
            return
        }
        val scope = scopeBox.selectedItem as LogScope
        val gen = generation.incrementAndGet()
        countLabel.text = "Loading…"
        ApplicationManager.getApplication().executeOnPooledThread {
            val result = try {
                val r = run(repository, GitCommand.LOG, logArguments(scope, LOG_LIMIT))
                if (r.success()) Result.success(parseLog(r.outputAsJoinedString)) else Result.failure(Exception(r.errorOutputAsJoinedString))
            } catch (e: ProcessCanceledException) {
                throw e
            } catch (e: Exception) {
                Result.failure(e)
            }
            ApplicationManager.getApplication().invokeLater({
                if (closed || gen != generation.get()) return@invokeLater
                model.remotes = repository.remotes.map { it.name }.toSet()
                all = result.getOrDefault(emptyList())
                applyFilter()
                result.exceptionOrNull()?.let { countLabel.text = "git log failed: ${it.message?.lines()?.firstOrNull().orEmpty()}" }
            }, ModalityState.any())
        }
    }

    private fun applyFilter() {
        val query = search.text
        val selectedHashes = selected().map { it.hash }.toSet()
        model.rows = all.filter { it.matches(query) }
        model.fireTableDataChanged()
        model.rows.forEachIndexed { i, e -> if (e.hash in selectedHashes) table.addRowSelectionInterval(i, i) }
        val limited = if (all.size >= LOG_LIMIT) " (latest $LOG_LIMIT)" else ""
        countLabel.text = if (query.isBlank()) "${all.size} commits$limited" else "${model.rows.size} of ${all.size} commits$limited"
        if (table.selectedRowCount == 0) details.text = ""
    }

    private fun showDetails() {
        val entry = selected().singleOrNull()
        val repository = selectedRepository()
        fileModel.clear()
        fileCommit = null
        if (entry == null || repository == null) {
            details.text = if (table.selectedRowCount > 1) "${table.selectedRowCount} commits selected" else ""
            return
        }
        val gen = detailGeneration.incrementAndGet()
        ApplicationManager.getApplication().executeOnPooledThread {
            val r = run(
                repository, GitCommand.SHOW,
                listOf("--stat", "--no-color", "--format=commit %H%nRefs:      %D%nAuthor:    %an <%ae>%nDate:      %ad%nCommitter: %cn <%ce>%nDate:      %cd%n%n%B", "--date=iso", entry.hash),
            )
            val text = if (r.success()) r.outputAsJoinedString else r.errorOutputAsJoinedString
            val filesResult = run(repository, GitCommand.SHOW, changedFilesArguments(entry.hash))
            val (parent, files) = if (filesResult.success()) parseChangedFiles(filesResult.outputAsJoinedString) else EMPTY_TREE to emptyList()
            ApplicationManager.getApplication().invokeLater({
                if (!closed && gen == detailGeneration.get()) {
                    fileParent = parent
                    fileCommit = entry
                    files.forEach(fileModel::addElement)
                    details.text = text
                    details.caretPosition = 0
                }
            }, ModalityState.any())
        }
    }

    /**
     * Opens [file]'s change in the commit with `git difftool` when the user configured a GUI diff tool
     * (diff.guitool, or diff.tool when it isn't terminal-only); otherwise, or if the tool fails to start, in IntelliJ's diff viewer.
     */
    private fun openDiff(file: ChangedFile) {
        val repository = selectedRepository() ?: return
        val entry = fileCommit ?: return
        val parent = fileParent
        ApplicationManager.getApplication().executeOnPooledThread {
            val mode = difftoolMode(gitConfig(repository, "diff.guitool"), gitConfig(repository, "diff.tool"))
            if (mode != null && launchDifftool(repository, difftoolArguments(mode, parent, entry.hash, file))) return@executeOnPooledThread
            showIdeDiff(repository, parent, entry, file)
        }
    }

    private fun gitConfig(repository: GitRepository, key: String): String? {
        val r = run(repository, GitCommand.CONFIG, listOf("--get", key))
        return if (r.success()) r.outputAsJoinedString.trim().ifEmpty { null } else null
    }

    /** Starts the external tool detached; false when git reports it couldn't launch it within a short grace period. */
    private fun launchDifftool(repository: GitRepository, args: List<String>): Boolean {
        val git = git4idea.config.GitExecutableManager.getInstance().getPathToGit(project)
        val commandLine = com.intellij.execution.configurations.GeneralCommandLine(listOf(git) + args)
            .withWorkingDirectory(repository.root.toNioPath())
            .withParentEnvironmentType(com.intellij.execution.configurations.GeneralCommandLine.ParentEnvironmentType.CONSOLE)
        return try {
            val process = commandLine.createProcess()
            process.outputStream.close()
            // Most GUI tools keep running; a quick non-zero exit means the tool is missing or misconfigured.
            if (process.waitFor(1500, java.util.concurrent.TimeUnit.MILLISECONDS) && process.exitValue() != 0) {
                val err = process.errorStream.bufferedReader().readText().lines().firstOrNull { it.isNotBlank() }.orEmpty()
                notify("git difftool failed ($err), opening IntelliJ's diff instead", error = true)
                false
            } else {
                // Drain output in the background so the tool never blocks on a full pipe.
                ApplicationManager.getApplication().executeOnPooledThread {
                    runCatching { process.inputStream.readAllBytes(); process.errorStream.readAllBytes() }
                }
                true
            }
        } catch (e: Exception) {
            notify("Couldn't start git difftool: ${e.message}", error = true)
            false
        }
    }

    private fun showIdeDiff(repository: GitRepository, parent: String, entry: LogEntry, file: ChangedFile) {
        fun content(rev: String, path: String, exists: Boolean): ByteArray {
            if (!exists) return ByteArray(0)
            val handler = git4idea.commands.GitBinaryHandler(project, repository.root, GitCommand.CAT_FILE)
            handler.addParameters("-p", "$rev:$path")
            return runCatching { handler.run() }.getOrDefault(ByteArray(0))
        }
        val before = content(parent, file.oldPath, file.status != 'A' && parent != EMPTY_TREE)
        val after = content(entry.hash, file.path, file.status != 'D')
        val fileType = com.intellij.openapi.fileTypes.FileTypeManager.getInstance().getFileTypeByFileName(file.path.substringAfterLast('/'))
        ApplicationManager.getApplication().invokeLater({
            if (closed) return@invokeLater
            val factory = com.intellij.diff.DiffContentFactory.getInstance()
            val request = com.intellij.diff.requests.SimpleDiffRequest(
                "${file.path} (${entry.shortHash})",
                factory.create(project, String(before, Charsets.UTF_8), fileType),
                factory.create(project, String(after, Charsets.UTF_8), fileType),
                "${parent.take(8)}: ${file.oldPath}",
                "${entry.shortHash}: ${file.path}",
            )
            com.intellij.diff.DiffManager.getInstance().showDiff(project, request)
        }, ModalityState.any())
    }

    private fun createPatch(toClipboard: Boolean) {
        val repository = selectedRepository() ?: return
        // Oldest first, so the patch applies in order.
        val entries = selected().reversed().takeIf { it.isNotEmpty() } ?: return
        val target: File? = if (toClipboard) null else {
            val descriptor = FileSaverDescriptor("Create Patch", "Save ${entries.size} commit(s) as a patch", "patch")
            val name = if (entries.size == 1) patchFileName(entries.single()) else "${repository.root.name}-${entries.size}-commits.patch"
            FileChooserFactory.getInstance().createSaveFileDialog(descriptor, project)
                .save(LocalFileSystem.getInstance().findFileByPath(System.getProperty("user.home")), name)?.file ?: return
        }
        object : Task.Backgroundable(project, "Creating patch", true) {
            override fun run(indicator: ProgressIndicator) {
                val patch = StringBuilder()
                for (e in entries) {
                    indicator.checkCanceled()
                    val r = run(repository, GitCommand.SHOW, listOf("--no-color", "--format=email", "--binary", "--patch", e.hash))
                    if (!r.success()) {
                        notify("Patch failed for ${e.shortHash}: ${r.errorOutputAsJoinedString}", error = true)
                        return
                    }
                    patch.append(r.outputAsJoinedString).append('\n')
                }
                if (target == null) {
                    ApplicationManager.getApplication().invokeLater({ copy(patch.toString()) }, ModalityState.any())
                    notify("Copied ${entries.size} commit(s) as a patch", error = false)
                } else {
                    target.writeText(patch.toString())
                    LocalFileSystem.getInstance().refreshIoFiles(listOf(target))
                    notify("Saved patch to ${FileUtil.getLocationRelativeToUserHome(target.path)}", error = false)
                }
            }
        }.queue()
    }

    private fun notify(message: String, error: Boolean) {
        val notifier = VcsNotifier.getInstance(project)
        if (error) notifier.notifyError("dev.dpras.multirepomerge.log", "Multi-repo log", message)
        else notifier.notifySuccess("dev.dpras.multirepomerge.log", "", message)
    }

    private fun run(repository: GitRepository, command: GitCommand, params: List<String>): GitCommandResult {
        val handler = GitLineHandler(project, repository.root, command)
        handler.setSilent(true)
        handler.addCustomEnvironmentVariable("GIT_OPTIONAL_LOCKS", "0")
        handler.addParameters(params)
        return Git.getInstance().runCommand(handler)
    }
}

private class LogTableModel : AbstractTableModel() {
    var rows: List<LogEntry> = emptyList()
    var remotes: Set<String> = emptySet()
    private val columns = arrayOf("Hash", "Message", "Author", "Date", "Kind", "Refs")

    override fun getRowCount() = rows.size
    override fun getColumnCount() = columns.size
    override fun getColumnName(column: Int) = columns[column]
    override fun getValueAt(rowIndex: Int, columnIndex: Int): Any {
        val e = rows[rowIndex]
        return when (columnIndex) {
            0 -> e.shortHash
            1 -> e.subject
            2 -> "${e.authorName} <${e.authorEmail}>"
            3 -> e.authorDate
            4 -> e.refKind(remotes)
            else -> e.refs.joinToString(", ")
        }
    }
}
