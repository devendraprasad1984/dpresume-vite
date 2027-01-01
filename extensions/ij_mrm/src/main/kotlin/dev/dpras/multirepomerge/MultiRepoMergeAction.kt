package dev.dpras.multirepomerge

import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.project.DumbAwareAction

/** Git › Merge Across Repositories…: the modeless dialog. The same table is also in the Multi-Repo Merge tool window. */
internal class MultiRepoMergeAction : DumbAwareAction() {
    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        val project = e.project
        e.presentation.isEnabledAndVisible = project != null && MultiRepoMergeLauncher.repositories(project).loaded.isNotEmpty()
    }

    override fun actionPerformed(e: AnActionEvent) {
        MultiRepoMergeLauncher.openDialog(e.project ?: return)
    }
}

/** Git › Show Multi-Repo Merge Tool Window: the dockable variant. */
internal class MultiRepoMergeToolWindowAction : DumbAwareAction() {
    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabledAndVisible = e.project != null
    }

    override fun actionPerformed(e: AnActionEvent) {
        MultiRepoMergeToolWindow.show(e.project ?: return)
    }
}

/** Git › Multi-Repo Log: opens or focuses the Log tab. */
internal class MultiRepoLogAction : DumbAwareAction() {
    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabledAndVisible = e.project != null
    }

    override fun actionPerformed(e: AnActionEvent) {
        MultiRepoMergeToolWindow.openLog(e.project ?: return)
    }
}
