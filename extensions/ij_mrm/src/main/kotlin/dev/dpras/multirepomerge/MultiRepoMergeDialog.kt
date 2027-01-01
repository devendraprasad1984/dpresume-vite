package dev.dpras.multirepomerge

import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import git4idea.repo.GitRepository
import java.awt.event.ActionEvent
import java.awt.event.WindowAdapter
import java.awt.event.WindowEvent
import javax.swing.Action
import javax.swing.JComponent

/**
 * Modeless, so IntelliJ's own merge dialogs (smart stash, conflicts, rollback) can open while it stays visible.
 * The table lives in [MultiRepoMergePanel], shared with the dockable tool window; "Dock" closes this and opens that.
 */
internal class MultiRepoMergeDialog(
    private val project: Project,
    repositories: List<GitRepository>,
    hiddenRepositoryPaths: List<String> = emptyList(),
) : DialogWrapper(project, null, true, IdeModalityType.MODELESS) {

    private val dockAction = object : DialogWrapperAction("Dock") {
        init {
            putValue(Action.SHORT_DESCRIPTION, "Close this window and show the table in the Multi-Repo Merge tool window")
        }

        override fun doAction(e: ActionEvent?) {
            close(OK_EXIT_CODE)
            MultiRepoMergeToolWindow.show(project)
        }
    }

    private val panel = MultiRepoMergePanel(
        project = project,
        repositories = repositories,
        hiddenRepositoryPaths = hiddenRepositoryPaths,
        parentDisposable = disposable,
        showButtonBar = false,
        extraLeftActions = listOf(dockAction, MultiRepoMergeToolWindow.logAction(project)),
    )

    init {
        title = "Merge Across Repositories"
        setCancelButtonText("Close")
        init()
        window?.addWindowFocusListener(object : WindowAdapter() {
            override fun windowGainedFocus(e: WindowEvent?) = panel.reloadAll()
        })
    }

    override fun createActions() = (panel.actions + cancelAction).toTypedArray()

    override fun createLeftSideActions() = panel.leftActions.toTypedArray()

    override fun getDimensionServiceKey() = "dev.dpras.multirepomerge.dialog"

    override fun getPreferredFocusedComponent(): JComponent = panel.preferredFocusedComponent

    override fun createCenterPanel(): JComponent = panel.component
}
