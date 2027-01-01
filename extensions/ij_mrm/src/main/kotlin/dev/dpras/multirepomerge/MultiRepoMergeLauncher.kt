package dev.dpras.multirepomerge

import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.module.ModuleManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.roots.ProjectFileIndex
import com.intellij.openapi.util.Disposer
import com.intellij.openapi.util.Key
import com.intellij.openapi.util.io.FileUtil
import git4idea.repo.GitRepository
import git4idea.repo.GitRepositoryManager

/** The repositories the table lists, plus the Git roots skipped because they aren't in a loaded module. */
internal data class RepositorySplit(val loaded: List<GitRepository>, val hidden: List<GitRepository>) {
    /** Every Git repository of the project, for the Log tab's selector. */
    val all: List<GitRepository> get() = loaded + hidden

    val hiddenPaths: List<String> get() = hidden.map { FileUtil.getLocationRelativeToUserHome(it.root.presentableUrl) }
}

/** Opens the table either as the modeless dialog or in the dockable tool window. */
internal object MultiRepoMergeLauncher {
    private val OPEN_DIALOG = Key.create<MultiRepoMergeDialog>("dev.dpras.multirepomerge.openDialog")

    /**
     * Git roots come from Settings › Version Control › Directory Mappings, which outlive unloaded modules and can point
     * anywhere. Uses only the platform's module model (no dependency on any workspace plugin), see [splitRepositories].
     */
    fun repositories(project: Project): RepositorySplit = ReadAction.computeBlocking<RepositorySplit, RuntimeException> {
        val index = ProjectFileIndex.getInstance(project)
        val unloadedRoots = ModuleManager.getInstance(project).unloadedModuleDescriptions
            .flatMap { it.contentRoots }.mapNotNull { it.presentableUrl.takeIf(String::isNotEmpty) }
        val repositories = GitRepositoryManager.getInstance(project).repositories
        val keep = splitRepositories(
            repositories.map { repo ->
                RepoPlacement(
                    path = repo.root.path,
                    inLoadedModule = index.getModuleForFile(repo.root, false) != null,
                    inUnloadedModule = unloadedRoots.any { FileUtil.isAncestor(it, repo.root.presentableUrl, false) },
                )
            },
        )
        val (loaded, hidden) = repositories.partition { it.root.path in keep }
        RepositorySplit(loaded, hidden)
    }

    /** Shows the modeless dialog, or brings the open one to the front. */
    fun openDialog(project: Project) {
        project.getUserData(OPEN_DIALOG)?.let { open ->
            open.window?.toFront()
            return
        }
        val split = repositories(project)
        if (split.loaded.isEmpty()) return
        val dialog = MultiRepoMergeDialog(project, split.loaded, split.hiddenPaths)
        project.putUserData(OPEN_DIALOG, dialog)
        Disposer.register(dialog.disposable) { project.putUserData(OPEN_DIALOG, null) }
        dialog.show()
    }
}
