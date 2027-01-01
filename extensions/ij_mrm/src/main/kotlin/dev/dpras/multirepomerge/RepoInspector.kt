package dev.dpras.multirepomerge

import com.intellij.dvcs.repo.Repository
import com.intellij.openapi.progress.ProcessCanceledException
import com.intellij.openapi.project.Project
import git4idea.commands.Git
import git4idea.commands.GitCommand
import git4idea.commands.GitCommandResult
import git4idea.commands.GitLineHandler
import git4idea.repo.GitRepository

internal data class Inspection(
    val currentBranch: String,
    val sources: List<String>,
    val counts: AheadBehind?,
    val status: RowStatus,
    val changes: LocalChanges = LocalChanges.NONE,
    val canCommit: Boolean = false,
    val pushTarget: PushTarget? = null,
    /** Commits on HEAD not yet on the upstream; 0 without one. */
    val pushAhead: Int = 0,
    val canPush: Boolean = false,
)

/** Reads one repository's state. Runs git, so call it off the EDT. */
internal object RepoInspector {
    fun inspect(project: Project, repository: GitRepository, source: String?): Inspection {
        val branches = repository.branches
        val sources = orderSources(
            local = branches.localBranches.map { it.name },
            remote = branches.remoteBranches.map { it.name },
            preferred = source,
        )
        val currentBranch = repository.currentBranch?.name
            ?: "detached at ${repository.currentRevision?.take(8) ?: "?"}"
        val state = when (repository.state) {
            Repository.State.NORMAL -> RepoState.NORMAL
            Repository.State.DETACHED -> RepoState.DETACHED
            Repository.State.MERGING -> RepoState.MERGING
            Repository.State.REBASING -> RepoState.REBASING
            else -> RepoState.OTHER_OPERATION
        }
        val sourceBranch = source?.takeIf { it.isNotBlank() }?.let { branches.findBranchByName(it) }

        return try {
            val counts = sourceBranch?.let {
                parseLeftRightCount(
                    run(project, repository, GitCommand.REV_LIST, "--left-right", "--count", "HEAD...${it.fullName}")
                        .outputOrNull() ?: "",
                )
            }
            // Untracked files count too: Commit stages them (git add --all). Merge only cares about tracked ones.
            val changes = run(project, repository, GitCommand.STATUS, "--porcelain", "--untracked-files=normal")
                .outputOrNull()?.let(::parsePorcelain) ?: LocalChanges.NONE
            val snapshot = RepoSnapshot(state, source, sourceBranch != null, counts, changes.tracked)
            val target = pushTargetOf(repository)
            val ahead = if (target != null && !target.setUpstream) {
                run(project, repository, GitCommand.REV_LIST, "--count", "refs/remotes/${target.remote}/${target.remoteBranch}..HEAD")
                    .outputOrNull()?.trim()?.toIntOrNull() ?: 0
            } else 0
            Inspection(
                currentBranch, sources, counts, statusFor(snapshot), changes, canCommit(state, changes),
                target, ahead, canPush(state, target, ahead),
            )
        } catch (e: ProcessCanceledException) {
            throw e
        } catch (e: Exception) {
            Inspection(currentBranch, sources, null, RowStatus.error(e.message ?: e.javaClass.simpleName))
        }
    }

    private fun pushTargetOf(repository: GitRepository): PushTarget? {
        val branch = repository.currentBranch?.name ?: return null
        val track = repository.getBranchTrackInfo(branch)
        val remotes = repository.remotes
        val target = pushTarget(branch, track?.remote?.name, track?.remoteBranch?.nameForRemoteOperations, remotes.map { it.name })
            ?: return null
        val remote = remotes.firstOrNull { it.name == target.remote }
        return target.copy(urls = remote?.let { it.pushUrls.ifEmpty { it.urls } }.orEmpty().toList())
    }

    private fun run(project: Project, repository: GitRepository, command: GitCommand, vararg params: String): GitCommandResult {
        val handler = GitLineHandler(project, repository.root, command)
        handler.setSilent(true)
        // Without this, `git status` may rewrite the index and wake up IntelliJ's change tracking on every refresh.
        handler.addCustomEnvironmentVariable("GIT_OPTIONAL_LOCKS", "0")
        handler.addParameters(*params)
        return Git.getInstance().runCommand(handler)
    }

    private fun GitCommandResult.outputOrNull(): String? = if (success()) outputAsJoinedString else null
}
