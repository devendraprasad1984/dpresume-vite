package dev.dpras.multirepomerge

import com.intellij.dvcs.repo.VcsRepositoryManager
import com.intellij.dvcs.repo.VcsRepositoryMappingListener
import com.intellij.icons.AllIcons
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.project.DumbAware
import com.intellij.openapi.project.DumbAwareAction
import com.intellij.openapi.project.Project
import com.intellij.openapi.util.Disposer
import com.intellij.openapi.wm.ToolWindow
import com.intellij.openapi.wm.ToolWindowFactory
import com.intellij.openapi.wm.ToolWindowManager
import com.intellij.openapi.wm.ex.ToolWindowManagerListener
import com.intellij.ui.content.ContentFactory
import com.intellij.util.ui.JBUI
import java.awt.BorderLayout
import javax.swing.JPanel
import javax.swing.SwingConstants

/**
 * The dockable variant: the same table as [MultiRepoMergeDialog], in a tool window that can be docked, floated,
 * split or moved to another window like any other. The table is rebuilt when the set of Git repositories changes.
 */
internal class MultiRepoMergeToolWindow : ToolWindowFactory, DumbAware {

    override fun createToolWindowContent(project: Project, toolWindow: ToolWindow) {
        toolWindow.setTitleActions(
            listOf(
                DumbAwareAction.create("Log", AllIcons.Vcs.History) { openLog(project) },
                DumbAwareAction.create("Reload Repository List", AllIcons.Actions.Refresh) { rebuild(project, toolWindow, force = true) },
                DumbAwareAction.create("Open as Window", AllIcons.Actions.MoveToWindow) {
                    toolWindow.hide()
                    MultiRepoMergeLauncher.openDialog(project)
                },
            ),
        )
        rebuild(project, toolWindow, force = true)
        val connection = project.messageBus.connect(toolWindow.disposable)
        // Repositories are discovered after startup, and roots come and go as modules load and unload.
        connection.subscribe(
            VcsRepositoryManager.VCS_REPOSITORY_MAPPING_UPDATED,
            VcsRepositoryMappingListener {
                ApplicationManager.getApplication().invokeLater({ rebuild(project, toolWindow, force = false) }, project.disposed)
            },
        )
        connection.subscribe(
            ToolWindowManagerListener.TOPIC,
            object : ToolWindowManagerListener {
                override fun toolWindowShown(shown: ToolWindow) {
                    if (shown.id == ID) toolWindow.contentManager.findContent(MERGE_TAB)?.getUserData(PANEL)?.reloadAll()
                }
            },
        )
    }

    /** Replaces the content, unless [force] is off and the repositories listed haven't changed. */
    private fun rebuild(project: Project, toolWindow: ToolWindow, force: Boolean) {
        if (project.isDisposed || toolWindow.isDisposed) return
        val split = MultiRepoMergeLauncher.repositories(project)
        val manager = toolWindow.contentManager
        val current = manager.findContent(MERGE_TAB)
        val key = split.loaded.map { it.root.path } to split.hiddenPaths
        // The Log tab lists every repository, so it follows changes even when the Merge table doesn't need rebuilding.
        manager.findContent(LOG_TAB)?.getUserData(LOG_PANEL)?.setRepositories(split.all)
        if (!force && current?.getUserData(SHOWN) == key) return

        val wasSelected = current == null || manager.selectedContent == current
        current?.let { manager.removeContent(it, true) }
        val disposable: Disposable = Disposer.newDisposable(toolWindow.disposable, "Multi-Repo Merge content")
        val content = if (split.loaded.isEmpty()) {
            Disposer.dispose(disposable)
            ContentFactory.getInstance().createContent(emptyState(), MERGE_TAB, false)
        } else {
            val panel = MultiRepoMergePanel(
                project = project,
                repositories = split.loaded,
                hiddenRepositoryPaths = split.hiddenPaths,
                parentDisposable = disposable,
                showButtonBar = true,
                extraLeftActions = listOf(logAction(project)),
            )
            ContentFactory.getInstance().createContent(panel.component, MERGE_TAB, false).apply {
                setDisposer(disposable)
                preferredFocusableComponent = panel.preferredFocusedComponent
                putUserData(PANEL, panel)
            }
        }
        content.isCloseable = false
        content.putUserData(SHOWN, key)
        manager.addContent(content, 0)
        if (wasSelected) manager.setSelectedContent(content)
    }

    private fun emptyState() = JPanel(BorderLayout()).apply {
        border = JBUI.Borders.empty(16)
        add(
            com.intellij.ui.components.JBLabel(
                "No Git repositories in this project's loaded modules yet. They appear here once IntelliJ detects them.",
                SwingConstants.CENTER,
            ),
            BorderLayout.CENTER,
        )
    }

    companion object {
        const val ID = "Multi-Repo Merge"
        private const val MERGE_TAB = "Merge"
        private const val LOG_TAB = "Log"
        private val LOG_PANEL = com.intellij.openapi.util.Key.create<MultiRepoLogPanel>("dev.dpras.multirepomerge.logPanel")
        private val PANEL = com.intellij.openapi.util.Key.create<MultiRepoMergePanel>("dev.dpras.multirepomerge.panel")
        private val SHOWN = com.intellij.openapi.util.Key.create<Any>("dev.dpras.multirepomerge.shownRepositories")

        /** Shows and focuses the tool window. */
        fun show(project: Project) {
            ToolWindowManager.getInstance(project).getToolWindow(ID)?.activate(null)
        }

        /** The "Log" button for the Merge tab and the dialog. */
        fun logAction(project: Project): javax.swing.Action = object : javax.swing.AbstractAction("Log") {
            override fun actionPerformed(e: java.awt.event.ActionEvent?) = openLog(project)
        }

        /** Opens the Log tab, or focuses it when it is already open, and shows the tool window. */
        fun openLog(project: Project, repository: git4idea.repo.GitRepository? = null) {
            val toolWindow = ToolWindowManager.getInstance(project).getToolWindow(ID) ?: return
            val manager = toolWindow.contentManager
            val existing = manager.findContent(LOG_TAB)
            val content = if (existing != null) {
                repository?.let { existing.getUserData(LOG_PANEL)?.select(it) }
                existing
            } else {
                val disposable = Disposer.newDisposable(toolWindow.disposable, "Multi-Repo Log content")
                val panel = MultiRepoLogPanel(project, MultiRepoMergeLauncher.repositories(project).all, disposable)
                repository?.let(panel::select)
                ContentFactory.getInstance().createContent(panel.component, LOG_TAB, false).apply {
                    setDisposer(disposable)
                    isCloseable = true
                    preferredFocusableComponent = panel.preferredFocusedComponent
                    putUserData(LOG_PANEL, panel)
                    manager.addContent(this)
                }
            }
            manager.setSelectedContent(content, true)
            toolWindow.activate(null, true)
        }
    }
}
