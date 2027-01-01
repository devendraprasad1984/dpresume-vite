package dev.dpras.multirepomerge

import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile
import git4idea.commands.Git
import git4idea.commands.GitCommand
import git4idea.commands.GitLineHandler

/** Runs [GitInvocation]s through IntelliJ's git executable, so its SSH/credential helpers and the Git console log apply. */
internal class IdeGitRunner(private val project: Project, private val root: VirtualFile) : GitRunner {
    override fun run(invocation: GitInvocation): GitResult {
        val command = when (invocation.command) {
            "add" -> GitCommand.ADD
            "diff" -> GitCommand.DIFF
            "commit" -> GitCommand.COMMIT
            "status" -> GitCommand.STATUS
            "push" -> GitCommand.PUSH
            else -> throw IllegalArgumentException("Unsupported git command: ${invocation.command}")
        }
        val handler = GitLineHandler(project, root, command)
        // add and commit show in the Git console like IntelliJ's own commit; the staged-changes probe stays quiet.
        handler.setSilent(invocation.command == "diff" || invocation.command == "status")
        if (invocation.config.isNotEmpty()) handler.addConfigParameters(invocation.config)
        invocation.env.forEach { (name, value) -> handler.addCustomEnvironmentVariable(name, value) }
        if (invocation.urls.isNotEmpty()) handler.setUrls(invocation.urls)
        handler.addParameters(invocation.params)
        val result = Git.getInstance().runCommand(handler)
        return GitResult(result.exitCode, result.outputAsJoinedString, result.errorOutputAsJoinedString)
    }
}
