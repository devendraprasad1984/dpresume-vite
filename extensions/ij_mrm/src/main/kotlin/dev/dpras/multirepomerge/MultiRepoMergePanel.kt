package dev.dpras.multirepomerge

import com.intellij.icons.AllIcons
import com.intellij.ide.util.PropertiesComponent
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ModalityState
import com.intellij.openapi.diagnostic.logger
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.progress.ProcessCanceledException
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.ComboBox
import com.intellij.openapi.ui.MessageDialogBuilder
import com.intellij.openapi.util.Disposer
import com.intellij.openapi.util.text.StringUtil
import com.intellij.openapi.vcs.VcsNotifier
import com.intellij.openapi.vcs.changes.VcsDirtyScopeManager
import com.intellij.ui.ColoredTableCellRenderer
import com.intellij.ui.ScrollPaneFactory
import com.intellij.ui.SimpleTextAttributes
import com.intellij.ui.TableUtil
import com.intellij.ui.components.JBCheckBox
import com.intellij.ui.components.JBLabel
import com.intellij.ui.dsl.builder.panel
import com.intellij.ui.table.JBTable
import com.intellij.util.concurrency.AppExecutorUtil
import com.intellij.util.ui.JBUI
import dev.dpras.multirepomerge.RepoTableModel.Companion.ACTION
import dev.dpras.multirepomerge.RepoTableModel.Companion.BRANCH
import dev.dpras.multirepomerge.RepoTableModel.Companion.CHECK
import dev.dpras.multirepomerge.RepoTableModel.Companion.COMMIT
import dev.dpras.multirepomerge.RepoTableModel.Companion.COUNTS
import dev.dpras.multirepomerge.RepoTableModel.Companion.PUSH
import dev.dpras.multirepomerge.RepoTableModel.Companion.REPO
import dev.dpras.multirepomerge.RepoTableModel.Companion.SOURCE
import dev.dpras.multirepomerge.RepoTableModel.Companion.STATUS
import git4idea.branch.GitBranchUiHandlerImpl
import git4idea.branch.GitBranchWorker
import git4idea.branch.GitBrancher
import git4idea.commands.Git
import git4idea.fetch.GitFetchSupport
import git4idea.repo.GitRepository
import git4idea.repo.GitRepositoryChangeListener
import java.awt.BorderLayout
import java.awt.FlowLayout
import java.awt.Component
import java.awt.event.MouseAdapter
import java.awt.event.MouseEvent
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import javax.swing.AbstractAction
import javax.swing.Action
import javax.swing.DefaultCellEditor
import javax.swing.DefaultComboBoxModel
import javax.swing.JButton
import javax.swing.JComponent
import javax.swing.JPanel
import javax.swing.JTable
import javax.swing.SwingConstants
import javax.swing.table.DefaultTableCellRenderer
import javax.swing.table.TableCellRenderer

private const val SOURCE_KEY = "dev.dpras.multirepomerge.source"
private const val BYPASS_HOOKS_KEY = "dev.dpras.multirepomerge.bypassHooks"
private const val BYPASS_PUSH_HOOKS_KEY = "dev.dpras.multirepomerge.bypassPushHooks"
private const val NOTIFICATION_ID = "dev.dpras.multirepomerge.commit"
private const val RELOAD_DELAY_MS = 300L
private val LOG = logger<MultiRepoMergePanel>()

private fun action(name: String, perform: () -> Unit): Action = object : AbstractAction(name) {
    override fun actionPerformed(e: java.awt.event.ActionEvent?) = perform()
}

/**
 * The table and everything it does, shared by the modeless dialog and the dockable tool window.
 * Rows refresh when a repository changes, after a fetch, commit, push or merge, and when the host asks ([reloadAll]).
 * Background work stops being applied once [parentDisposable] is disposed.
 */
internal class MultiRepoMergePanel(
    private val project: Project,
    repositories: List<GitRepository>,
    private val hiddenRepositoryPaths: List<String>,
    parentDisposable: Disposable,
    /** The tool window shows its own button bar; the dialog puts [actions] and [leftActions] in its footer instead. */
    showButtonBar: Boolean,
    extraLeftActions: List<Action> = emptyList(),
) {
    private val properties = PropertiesComponent.getInstance(project)
    private val model = RepoTableModel(repositories.sortedBy { it.root.name.lowercase() }.map(::RepoRow))
    private val table = JBTable(model)
    private val sourceField = ComboBox<String>().apply { isEditable = true }
    private var sourceChoices: List<String> = emptyList()
    private val pendingReloads: MutableSet<GitRepository> = ConcurrentHashMap.newKeySet()
    @Volatile private var closed = false
    private var fetching = false
    private var lastCommitMessage = ""
    private val bypassHooksBox = JBCheckBox("Bypass Git hooks", properties.getBoolean(BYPASS_HOOKS_KEY, false)).apply {
        toolTipText = "Commit with --no-verify and no hooks directory, so pre-commit, commit-msg and husky hooks don't run"
        addActionListener { properties.setValue(BYPASS_HOOKS_KEY, isSelected, false) }
    }
    private val bypassPushHooksBox = JBCheckBox("Bypass hooks on push", properties.getBoolean(BYPASS_PUSH_HOOKS_KEY, false)).apply {
        toolTipText = "Push with --no-verify and no hooks directory, so pre-push and husky hooks don't run"
        addActionListener { properties.setValue(BYPASS_PUSH_HOOKS_KEY, isSelected, false) }
    }

    // Deliberately never a default button: Enter in the "Merge from" field must not start a merge.
    private val mergeCheckedAction = action("Merge Checked") { mergeRows(model.rows.filter { it.checked }) }
    private val commitAllAction = action("Commit All") { commitRows(model.rows) }
    private val pushAllAction = action("Push All") { pushRows(model.rows) }
    private val fetchAction = action("Fetch All") { fetchAll() }
    private val refreshAction = action("Refresh") { reloadAll() }

    /** Right-hand buttons, in footer order. */
    val actions: List<Action> = listOf(commitAllAction, pushAllAction, mergeCheckedAction)

    /** Left-hand buttons, in footer order. */
    val leftActions: List<Action> = listOf(fetchAction, refreshAction) + extraLeftActions

    val component: JComponent
    val preferredFocusedComponent: JComponent get() = table

    init {
        val preferred = properties.getValue(SOURCE_KEY, DEFAULT_SOURCE)
        model.rows.forEach { it.source = preferred }
        sourceField.item = preferred
        model.onCheckedChanged = ::updateActions
        model.onSourceChanged = { row ->
            if (!row.busy) {
                row.status = RowStatus.LOADING
                row.counts = null
            }
            scheduleReload(row)
            updateActions()
        }
        component = createComponent(showButtonBar)
        Disposer.register(parentDisposable) { closed = true }
        project.messageBus.connect(parentDisposable).subscribe(
            GitRepository.GIT_REPO_CHANGE,
            GitRepositoryChangeListener { changed -> model.rows.firstOrNull { it.repository == changed }?.let(::scheduleReload) },
        )
        updateActions()
        reloadAll()
    }

    private fun createComponent(showButtonBar: Boolean): JComponent {
        configureTable()
        val applyButton = JButton("Apply to All").apply { addActionListener { applySourceToAll() } }
        sourceField.addActionListener { if (it.actionCommand == "comboBoxEdited") applySourceToAll() }
        val header = JPanel(BorderLayout(JBUI.scale(8), 0)).apply {
            add(JBLabel("Merge from:"), BorderLayout.WEST)
            add(sourceField, BorderLayout.CENTER)
            add(applyButton, BorderLayout.EAST)
        }
        val hint = panel {
            row {
                cell(bypassHooksBox)
                cell(bypassPushHooksBox)
                    .comment(
                        "Commit stages every change, untracked files included. Push sends the current branch to its upstream " +
                            "(or creates it on origin), never forced. Ticked boxes skip Git hooks.",
                        maxLineLength = 140,
                    )
            }
            row {
                comment(
                    "Merges into each repository's current branch with IntelliJ's merge: local changes are stashed if needed, " +
                        "and conflicts open the resolver. Checked rows that merge the same branch run as one operation, " +
                        "so they can be rolled back together.",
                    maxLineLength = 140,
                )
            }
            hiddenRepositoriesNote(hiddenRepositoryPaths)?.let { note ->
                row { comment(note, maxLineLength = 140) }
            }
        }
        val south = if (!showButtonBar) hint else JPanel(BorderLayout(0, JBUI.scale(8))).apply {
            add(hint, BorderLayout.CENTER)
            add(buttonBar(), BorderLayout.SOUTH)
        }
        return JPanel(BorderLayout(0, JBUI.scale(8))).apply {
            add(header, BorderLayout.NORTH)
            add(ScrollPaneFactory.createScrollPane(table), BorderLayout.CENTER)
            add(south, BorderLayout.SOUTH)
            if (showButtonBar) border = JBUI.Borders.empty(8) else preferredSize = JBUI.size(1080, 280)
        }
    }

    private fun buttonBar(): JComponent {
        fun row(actions: List<Action>) = JPanel(FlowLayout(FlowLayout.LEFT, JBUI.scale(6), 0)).apply {
            actions.forEach { add(JButton(it)) }
        }
        return JPanel(BorderLayout()).apply {
            add(row(leftActions), BorderLayout.WEST)
            add(row(actions), BorderLayout.EAST)
        }
    }

    private fun configureTable() {
        table.setShowGrid(false)
        table.tableHeader.reorderingAllowed = false
        table.putClientProperty("terminateEditOnFocusLost", true)
        table.emptyText.text = "No Git repositories in this project's loaded modules"
        val buttonHeight = JButton("Merge").preferredSize.height
        val comboHeight = ComboBox<String>().preferredSize.height
        table.rowHeight = maxOf(table.rowHeight, buttonHeight + JBUI.scale(4), comboHeight + JBUI.scale(2))

        val columns = table.columnModel
        columns.getColumn(CHECK).apply {
            maxWidth = JBUI.scale(32)
            preferredWidth = maxWidth
        }
        columns.getColumn(REPO).apply {
            preferredWidth = JBUI.scale(220)
            cellRenderer = IconTextRenderer(AllIcons.Nodes.Folder, SimpleTextAttributes.REGULAR_BOLD_ATTRIBUTES)
        }
        columns.getColumn(BRANCH).apply {
            preferredWidth = JBUI.scale(230)
            cellRenderer = IconTextRenderer(AllIcons.Vcs.Branch, SimpleTextAttributes.REGULAR_ATTRIBUTES)
        }
        columns.getColumn(SOURCE).apply {
            preferredWidth = JBUI.scale(200)
            cellEditor = SourceCellEditor()
            cellRenderer = IconTextRenderer(AllIcons.Vcs.Merge, SimpleTextAttributes.REGULAR_ATTRIBUTES)
        }
        columns.getColumn(COUNTS).apply {
            preferredWidth = JBUI.scale(110)
            cellRenderer = DefaultTableCellRenderer().apply {
                horizontalAlignment = SwingConstants.CENTER
                toolTipText = "↓ commits to merge in · ↑ commits only on the current branch"
            }
        }
        columns.getColumn(STATUS).apply {
            preferredWidth = JBUI.scale(380)
            cellRenderer = StatusRenderer()
        }
        columns.getColumn(ACTION).apply {
            preferredWidth = JBUI.scale(96)
            maxWidth = JBUI.scale(120)
            cellRenderer = MergeButtonRenderer()
        }
        columns.getColumn(COMMIT).apply {
            preferredWidth = JBUI.scale(110)
            maxWidth = JBUI.scale(140)
            cellRenderer = CommitButtonRenderer()
        }
        columns.getColumn(PUSH).apply {
            preferredWidth = JBUI.scale(110)
            maxWidth = JBUI.scale(140)
            cellRenderer = PushButtonRenderer()
        }

        table.addMouseListener(object : MouseAdapter() {
            override fun mouseClicked(e: MouseEvent) {
                val viewRow = table.rowAtPoint(e.point)
                val viewColumn = table.columnAtPoint(e.point)
                if (viewRow < 0 || viewColumn < 0) return
                val row = model.rows[table.convertRowIndexToModel(viewRow)]
                when (table.convertColumnIndexToModel(viewColumn)) {
                    ACTION -> mergeRows(listOf(row))
                    COMMIT -> commitRows(listOf(row))
                    PUSH -> pushRows(listOf(row))
                }
            }
        })
    }

    private fun applySourceToAll() {
        TableUtil.stopEditing(table)
        val source = ((sourceField.editor.item as? String) ?: sourceField.item)?.trim().orEmpty()
        if (source.isEmpty()) return
        properties.setValue(SOURCE_KEY, source, DEFAULT_SOURCE)
        model.rows.forEach { row ->
            row.source = source
            if (!row.busy) {
                row.status = RowStatus.LOADING
                row.counts = null
            }
        }
        model.fireTableDataChanged()
        updateActions()
        reloadAll()
    }

    fun reloadAll() = model.rows.forEach(::scheduleReload)

    // Coalesces the bursts of change events a merge or fetch produces into one git call per repository.
    private fun scheduleReload(row: RepoRow) {
        if (closed || !pendingReloads.add(row.repository)) return
        AppExecutorUtil.getAppScheduledExecutorService().schedule(
            Runnable {
                pendingReloads.remove(row.repository)
                if (closed) return@Runnable
                val inspection = try {
                    RepoInspector.inspect(project, row.repository, row.source)
                } catch (e: ProcessCanceledException) {
                    return@Runnable
                } catch (e: Exception) {
                    LOG.warn("Couldn't inspect ${row.name}", e)
                    return@Runnable
                }
                ApplicationManager.getApplication().invokeLater({ if (!closed) applyInspection(row, inspection) }, ModalityState.any())
            },
            RELOAD_DELAY_MS,
            TimeUnit.MILLISECONDS,
        )
    }

    private fun applyInspection(row: RepoRow, inspection: Inspection) {
        row.currentBranch = inspection.currentBranch
        row.sources = inspection.sources
        row.counts = inspection.counts
        row.changes = inspection.changes
        row.canCommit = inspection.canCommit
        row.pushTarget = inspection.pushTarget
        row.pushAhead = inspection.pushAhead
        row.canPush = inspection.canPush
        row.status = when {
            row.merging -> RowStatus.MERGING
            row.committing -> RowStatus.COMMITTING
            row.pushing -> RowStatus.PUSHING
            else -> withCommitNote(row.commitNote, inspection.status)
        }
        model.rowChanged(row)
        refreshSourceChoices()
        updateActions()
    }

    private fun refreshSourceChoices() {
        val current = (sourceField.editor.item as? String) ?: sourceField.item
        val choices = model.rows.flatMap { it.sources }.distinct()
        if (choices == sourceChoices) return
        sourceChoices = choices
        sourceField.model = DefaultComboBoxModel(choices.toTypedArray())
        sourceField.item = current
    }

    private fun updateActions() {
        mergeCheckedAction.isEnabled = model.rows.any { it.checked && it.status.canMerge && !it.busy }
        commitAllAction.isEnabled = model.rows.any { it.canCommit && !it.busy }
        pushAllAction.isEnabled = model.rows.any { it.canPush && !it.busy }
        fetchAction.isEnabled = !fetching
    }

    private fun mergeRows(candidates: List<RepoRow>) {
        TableUtil.stopEditing(table)
        val ready = candidates.filter { it.status.canMerge && !it.busy }
        if (ready.isEmpty()) return
        val groups = groupBySource(ready) { it.source }
        val summary = groups.entries.joinToString("\n\n") { (source, rows) ->
            "Merge '$source' into:\n" + rows.joinToString("\n") { "   ${it.name}  →  ${it.currentBranch}" }
        }
        val confirmed = MessageDialogBuilder.yesNo("Merge Across Repositories", summary)
            .yesText("Merge")
            .noText("Cancel")
            .ask(component)
        if (!confirmed) return
        // Swing listeners don't hold the write-intent lock that saveAllDocuments needs; invokeLater runnables do.
        ApplicationManager.getApplication().invokeLater({
            if (closed) return@invokeLater
            FileDocumentManager.getInstance().saveAllDocuments()
            groups.forEach { (source, rows) -> startMerge(source, rows) }
        }, ModalityState.stateForComponent(component))
    }

    private fun startMerge(source: String, rows: List<RepoRow>) {
        val repositories = rows.map { it.repository }
        val reference = repositories.firstNotNullOfOrNull { it.branches.findBranchByName(source) } ?: return
        rows.forEach {
            it.merging = true
            it.commitNote = null
            it.status = RowStatus.MERGING
            model.rowChanged(it)
        }
        updateActions()
        val target = if (rows.size == 1) rows.single().name else "${rows.size} repositories"
        // GitBranchWorker is the synchronous engine behind GitBrancher.merge; running it in our own task tells us when it ends.
        object : Task.Backgroundable(project, "Merging $source into $target", true) {
            override fun run(indicator: ProgressIndicator) {
                GitBranchWorker(project, Git.getInstance(), GitBranchUiHandlerImpl(project, indicator))
                    .merge(reference, GitBrancher.DeleteOnMergeOption.NOTHING, repositories)
            }

            override fun onFinished() {
                rows.forEach {
                    it.merging = false
                    scheduleReload(it)
                }
            }
        }.queue()
    }

    /** Commit (one row) and Commit All share this: ask for a message, then stage and commit each repository in turn. */
    private fun commitRows(candidates: List<RepoRow>) {
        TableUtil.stopEditing(table)
        val ready = candidates.filter { it.canCommit && !it.busy }
        if (ready.isEmpty()) return
        val prompt = CommitMessageDialog(project, component, ready.map { it.name to it.changes }, lastCommitMessage, bypassHooksBox.isSelected)
        if (!prompt.showAndGet()) return
        val message = prompt.message
        val bypassHooks = prompt.bypassHooks
        lastCommitMessage = message
        if (bypassHooks != bypassHooksBox.isSelected) {
            bypassHooksBox.isSelected = bypassHooks
            properties.setValue(BYPASS_HOOKS_KEY, bypassHooks, false)
        }
        ApplicationManager.getApplication().invokeLater({
            if (closed) return@invokeLater
            // Commit what the editor shows, as IntelliJ's own commit does.
            FileDocumentManager.getInstance().saveAllDocuments()
            startCommit(ready, message, bypassHooks)
        }, ModalityState.stateForComponent(component))
    }

    private fun startCommit(rows: List<RepoRow>, message: String, bypassHooks: Boolean) {
        rows.forEach {
            it.committing = true
            it.commitNote = null
            it.status = RowStatus.COMMITTING
            model.rowChanged(it)
        }
        updateActions()
        val target = if (rows.size == 1) rows.single().name else "${rows.size} repositories"
        object : Task.Backgroundable(project, "Committing $target", true) {
            private var results: List<Pair<RepoRow, CommitOutcome>> = emptyList()

            override fun run(indicator: ProgressIndicator) {
                indicator.isIndeterminate = false
                var done = 0
                results = commitEach(
                    items = rows,
                    runnerFor = { row ->
                        indicator.checkCanceled()
                        indicator.text = "Committing ${row.name}"
                        IdeGitRunner(project, row.repository.root)
                    },
                    message = message,
                    bypassHooks = bypassHooks,
                ) { row, outcome ->
                    if (outcome !is CommitOutcome.Failed) row.repository.update()
                    else LOG.info("Commit failed in ${row.name}: ${outcome.detail}")
                    indicator.fraction = (++done).toDouble() / rows.size
                    ApplicationManager.getApplication().invokeLater({
                        row.commitNote = commitStatus(outcome, bypassHooks)
                        row.committing = false
                        row.status = row.commitNote!!
                        model.rowChanged(row)
                    }, ModalityState.any())
                }
            }

            override fun onFinished() {
                rows.forEach {
                    it.committing = false
                    scheduleReload(it)
                }
                updateActions()
                // The Commit tool window and file colours pick up the new HEAD without waiting for a VFS refresh.
                VcsDirtyScopeManager.getInstance(project).markEverythingDirty()
                notifyCommitResults(results, bypassHooks)
            }
        }.queue()
    }

    private fun notifyCommitResults(results: List<Pair<RepoRow, CommitOutcome>>, bypassHooks: Boolean) {
        if (results.isEmpty()) return
        val report = StringUtil.escapeXmlEntities(commitReport(results.map { (row, outcome) -> row.name to outcome }))
            .replace("\n", "<br>")
        val hooks = if (bypassHooks) " (hooks bypassed)" else ""
        val notifier = VcsNotifier.getInstance(project)
        val failures = results.mapNotNull { it.second as? CommitOutcome.Failed }
        when {
            failures.isEmpty() -> notifier.notifySuccess(NOTIFICATION_ID, "Committed$hooks", report)
            else -> notifier.notifyError(
                NOTIFICATION_ID,
                "Commit failed in ${failures.size} of ${results.size}$hooks",
                // The hook's own output (lint errors, say) is what the user needs to fix it.
                report + failures.firstOrNull { it.detail.isNotBlank() }?.let {
                    "<br><br><pre>" + StringUtil.escapeXmlEntities(it.detail.lines().takeLast(15).joinToString("\n")) + "</pre>"
                }.orEmpty(),
            )
        }
    }

    /** Push (one row) and Push All share this: confirm the targets, then push each repository in turn. */
    private fun pushRows(candidates: List<RepoRow>) {
        TableUtil.stopEditing(table)
        val ready = candidates.mapNotNull { row -> row.pushTarget?.takeIf { row.canPush && !row.busy }?.let { row to it } }
        if (ready.isEmpty()) return
        val bypassHooks = bypassPushHooksBox.isSelected
        val summary = pushSummary(ready.map { (row, target) -> Triple(row.name, target, row.pushAhead) }, bypassHooks)
        val confirmed = MessageDialogBuilder.yesNo(if (ready.size == 1) "Push ${ready.single().first.name}" else "Push ${ready.size} Repositories", summary)
            .yesText("Push")
            .noText("Cancel")
            .ask(component)
        if (!confirmed) return
        startPush(ready, bypassHooks)
    }

    private fun startPush(items: List<Pair<RepoRow, PushTarget>>, bypassHooks: Boolean) {
        val rows = items.map { it.first }
        rows.forEach {
            it.pushing = true
            it.commitNote = null
            it.status = RowStatus.PUSHING
            model.rowChanged(it)
        }
        updateActions()
        val target = if (rows.size == 1) rows.single().name else "${rows.size} repositories"
        object : Task.Backgroundable(project, "Pushing $target", true) {
            private var results: List<Pair<RepoRow, PushOutcome>> = emptyList()

            override fun run(indicator: ProgressIndicator) {
                indicator.isIndeterminate = false
                var done = 0
                results = pushEach(
                    items = items,
                    runnerFor = { row ->
                        indicator.checkCanceled()
                        indicator.text = "Pushing ${row.name}"
                        IdeGitRunner(project, row.repository.root)
                    },
                    bypassHooks = bypassHooks,
                ) { row, outcome ->
                    row.repository.update()
                    if (outcome is PushOutcome.Failed) LOG.info("Push failed in ${row.name}: ${outcome.detail}")
                    if (outcome is PushOutcome.Rejected) LOG.info("Push rejected in ${row.name}: ${outcome.detail}")
                    indicator.fraction = (++done).toDouble() / rows.size
                    ApplicationManager.getApplication().invokeLater({
                        row.commitNote = pushStatus(outcome, bypassHooks)
                        row.pushing = false
                        row.status = row.commitNote!!
                        model.rowChanged(row)
                    }, ModalityState.any())
                }
            }

            override fun onFinished() {
                rows.forEach {
                    it.pushing = false
                    scheduleReload(it)
                }
                updateActions()
                notifyPushResults(results, bypassHooks)
            }
        }.queue()
    }

    private fun notifyPushResults(results: List<Pair<RepoRow, PushOutcome>>, bypassHooks: Boolean) {
        if (results.isEmpty()) return
        val report = StringUtil.escapeXmlEntities(pushReport(results.map { (row, outcome) -> row.name to outcome }))
            .replace("\n", "<br>")
        val hooks = if (bypassHooks) " (hooks bypassed)" else ""
        val notifier = VcsNotifier.getInstance(project)
        val problems = results.map { it.second }.filter { it is PushOutcome.Failed || it is PushOutcome.Rejected }
        if (problems.isEmpty()) {
            notifier.notifySuccess(NOTIFICATION_ID, "Pushed$hooks", report)
            return
        }
        val detail = problems.firstNotNullOfOrNull {
            when (it) {
                is PushOutcome.Failed -> it.detail
                is PushOutcome.Rejected -> it.detail
                else -> null
            }?.takeIf(String::isNotBlank)
        }
        notifier.notifyError(
            NOTIFICATION_ID,
            "Push failed in ${problems.size} of ${results.size}$hooks",
            report + detail?.let { "<br><br><pre>" + StringUtil.escapeXmlEntities(it.lines().takeLast(15).joinToString("\n")) + "</pre>" }.orEmpty(),
        )
    }

    private fun fetchAll() {
        if (fetching) return
        fetching = true
        updateActions()
        val repositories = model.rows.map { it.repository }
        object : Task.Backgroundable(project, "Fetching ${repositories.size} repositories", true) {
            override fun run(indicator: ProgressIndicator) {
                GitFetchSupport.fetchSupport(project).fetchAllRemotes(repositories).showNotificationIfFailed()
            }

            override fun onFinished() {
                fetching = false
                if (closed) return
                updateActions()
                reloadAll()
            }
        }.queue()
    }

    private inner class SourceCellEditor : DefaultCellEditor(ComboBox<String>()) {
        @Suppress("UNCHECKED_CAST")
        private val combo = editorComponent as ComboBox<String>

        init {
            combo.isEditable = true
            clickCountToStart = 1
        }

        override fun getTableCellEditorComponent(table: JTable, value: Any?, isSelected: Boolean, row: Int, column: Int): Component {
            val repoRow = model.rows[table.convertRowIndexToModel(row)]
            combo.model = DefaultComboBoxModel(repoRow.sources.toTypedArray())
            combo.selectedItem = repoRow.source
            return combo
        }
    }
}

private class IconTextRenderer(private val rowIcon: javax.swing.Icon, private val attributes: SimpleTextAttributes) :
    ColoredTableCellRenderer() {
    override fun customizeCellRenderer(table: JTable, value: Any?, selected: Boolean, hasFocus: Boolean, row: Int, column: Int) {
        val text = value?.toString().orEmpty()
        if (text.isEmpty()) return
        icon = rowIcon
        append(text, attributes)
        toolTipText = text
    }
}

private class StatusRenderer : ColoredTableCellRenderer() {
    override fun customizeCellRenderer(table: JTable, value: Any?, selected: Boolean, hasFocus: Boolean, row: Int, column: Int) {
        val status = value as? RowStatus ?: return
        icon = when (status.severity) {
            Severity.OK -> AllIcons.General.InspectionsOK
            Severity.WARNING -> AllIcons.General.Warning
            Severity.ERROR -> AllIcons.General.Error
            Severity.BUSY -> AllIcons.Actions.Refresh
            Severity.INFO -> AllIcons.General.Information
        }
        append(status.text, if (status.severity == Severity.ERROR) SimpleTextAttributes.ERROR_ATTRIBUTES else SimpleTextAttributes.REGULAR_ATTRIBUTES)
        toolTipText = status.text
    }
}

private class PushButtonRenderer : TableCellRenderer {
    private val button = JButton("Push")

    override fun getTableCellRendererComponent(
        table: JTable,
        value: Any?,
        isSelected: Boolean,
        hasFocus: Boolean,
        row: Int,
        column: Int,
    ): Component = button.apply {
        val cell = value as? PushCell
        text = cell?.text ?: "Push"
        isEnabled = cell?.enabled == true
    }
}

private class CommitButtonRenderer : TableCellRenderer {
    private val button = JButton("Commit")

    override fun getTableCellRendererComponent(
        table: JTable,
        value: Any?,
        isSelected: Boolean,
        hasFocus: Boolean,
        row: Int,
        column: Int,
    ): Component = button.apply {
        val cell = value as? CommitCell
        text = cell?.text ?: "Commit"
        isEnabled = cell?.enabled == true
    }
}

private class MergeButtonRenderer : TableCellRenderer {
    private val button = JButton("Merge")

    override fun getTableCellRendererComponent(
        table: JTable,
        value: Any?,
        isSelected: Boolean,
        hasFocus: Boolean,
        row: Int,
        column: Int,
    ): Component = button.apply { isEnabled = value == true }
}
