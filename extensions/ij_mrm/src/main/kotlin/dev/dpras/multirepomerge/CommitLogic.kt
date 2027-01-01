package dev.dpras.multirepomerge

// Commit flow, free of IntelliJ APIs: git is reached through [GitRunner], so tests can drive it with a fake
// or with a real git binary in a temporary repository.

/** Tracked changes (staged or not) and untracked entries, from `git status --porcelain`. */
data class LocalChanges(val tracked: Int, val untracked: Int) {
    val total get() = tracked + untracked

    companion object {
        val NONE = LocalChanges(0, 0)
    }
}

/** Parses `git status --porcelain --untracked-files=normal`; untracked entries start with "??". */
fun parsePorcelain(porcelain: String): LocalChanges {
    val lines = porcelain.lineSequence().filter { it.isNotBlank() }.toList()
    val untracked = lines.count { it.startsWith("??") }
    return LocalChanges(tracked = lines.size - untracked, untracked = untracked)
}

/** A commit needs something to commit and a repository on a branch with no merge, rebase or cherry-pick running. */
fun canCommit(state: RepoState, changes: LocalChanges): Boolean = state == RepoState.NORMAL && changes.total > 0

fun commitButtonText(changes: LocalChanges): String = if (changes.total > 0) "Commit (${changes.total})" else "Commit"

/** One git call: `git [-c config]... <command> [params]...`, with extra environment variables. */
data class GitInvocation(
    val command: String,
    val params: List<String>,
    val config: List<String> = emptyList(),
    val env: Map<String, String> = emptyMap(),
    /** Remote URLs for push, so IntelliJ's SSH and HTTP credential helpers know which host to answer for. */
    val urls: List<String> = emptyList(),
) {
    /** The full argument list after `git`, as a terminal would run it. */
    val commandLine: List<String> get() = config.flatMap { listOf("-c", it) } + command + params
}

data class GitResult(val exitCode: Int, val stdout: String, val stderr: String) {
    val success get() = exitCode == 0
}

fun interface GitRunner {
    fun run(invocation: GitInvocation): GitResult
}

/**
 * How hooks are skipped when the user ticks "Bypass Git hooks":
 * - `--no-verify` skips pre-commit and commit-msg, the ones that lint or reject a commit.
 * - `core.hooksPath` pointed at the null device also skips prepare-commit-msg and post-commit, which --no-verify keeps.
 * - `HUSKY=0` makes husky's own scripts exit early in case a hook is still reached some other way.
 */
fun nullDevice(osName: String = System.getProperty("os.name")): String =
    if (osName.startsWith("Windows", ignoreCase = true)) "NUL" else "/dev/null"

data class CommitPlan(val stage: GitInvocation, val checkStaged: GitInvocation, val commit: GitInvocation)

fun commitPlan(message: String, bypassHooks: Boolean, devNull: String = nullDevice()): CommitPlan {
    val hookConfig = if (bypassHooks) listOf("core.hooksPath=$devNull") else emptyList()
    val hookEnv = if (bypassHooks) mapOf("HUSKY" to "0") else emptyMap()
    val commitParams = buildList {
        if (bypassHooks) add("--no-verify")
        add("-m")
        add(message)
    }
    return CommitPlan(
        stage = GitInvocation("add", listOf("--all")),
        // Exit code 1 means something is staged; 0 means the index matches HEAD.
        checkStaged = GitInvocation("diff", listOf("--cached", "--quiet")),
        commit = GitInvocation("commit", commitParams, hookConfig, hookEnv),
    )
}

sealed interface CommitOutcome {
    data class Committed(val hash: String?, val summary: String) : CommitOutcome
    data object NothingToCommit : CommitOutcome
    /** [message] is one line for the table; [detail] is git's full output (a hook's lint errors, say). */
    data class Failed(val step: String, val message: String, val detail: String = "") : CommitOutcome
}

/** Stages every change (tracked and untracked, honouring .gitignore), then commits it. */
fun runCommit(runner: GitRunner, message: String, bypassHooks: Boolean, devNull: String = nullDevice()): CommitOutcome {
    val trimmed = message.trim()
    if (trimmed.isEmpty()) return CommitOutcome.Failed("message", "Commit message is empty")
    val plan = commitPlan(trimmed, bypassHooks, devNull)

    val staged = runner.run(plan.stage)
    if (!staged.success) return failed("add", staged)

    val check = runner.run(plan.checkStaged)
    when (check.exitCode) {
        0 -> return CommitOutcome.NothingToCommit
        1 -> Unit
        else -> return failed("diff", check)
    }

    val commit = runner.run(plan.commit)
    if (!commit.success) return failed("commit", commit)
    return CommitOutcome.Committed(parseCommitHash(commit.stdout), trimmed.lineSequence().first())
}

/** Reads the hash from git's "[branch abc1234] subject" or "[main (root-commit) abc1234] subject" line. */
fun parseCommitHash(stdout: String): String? =
    stdout.lineSequence().firstNotNullOfOrNull { Regex("""^\[.*\s([0-9a-f]{7,40})]""").find(it.trim())?.groupValues?.get(1) }

private fun failed(step: String, result: GitResult): CommitOutcome.Failed {
    val lines = (result.stderr.lineSequence() + result.stdout.lineSequence())
        .map { it.trim() }
        .filter { it.isNotEmpty() && !it.startsWith("hint:") }
        .toList()
    // husky and most hook runners print the reason last ("husky - pre-commit script failed (code 1)").
    val message = lines.lastOrNull { it.startsWith("fatal:") || it.startsWith("error:") || it.startsWith("husky") }
        ?: lines.firstOrNull()
        ?: "git exited with code ${result.exitCode}"
    return CommitOutcome.Failed(step, message, listOf(result.stdout, result.stderr).filter { it.isNotBlank() }.joinToString("\n").trim())
}

fun commitStatus(outcome: CommitOutcome, bypassHooks: Boolean): RowStatus = when (outcome) {
    is CommitOutcome.Committed ->
        RowStatus("Committed ${outcome.hash ?: ""}".trimEnd() + ": ${outcome.summary}", Severity.OK, false)
    CommitOutcome.NothingToCommit -> RowStatus("Nothing to commit", Severity.INFO, false)
    is CommitOutcome.Failed -> RowStatus.error(
        "Commit failed: ${outcome.message}" +
            if (outcome.step == "commit" && !bypassHooks) " (if a hook rejected it, tick Bypass Git hooks)" else "",
    )
}

/**
 * Commits each item in turn with the same message. Repositories are independent, so one failure (a hook rejecting the
 * commit, say) doesn't stop the others; every outcome is reported.
 */
fun <T> commitEach(
    items: List<T>,
    runnerFor: (T) -> GitRunner,
    message: String,
    bypassHooks: Boolean,
    devNull: String = nullDevice(),
    onEach: (T, CommitOutcome) -> Unit = { _, _ -> },
): List<Pair<T, CommitOutcome>> = items.map { item ->
    val outcome = try {
        runCommit(runnerFor(item), message, bypassHooks, devNull)
    } catch (e: RuntimeException) {
        if (e.javaClass.name == "com.intellij.openapi.progress.ProcessCanceledException") throw e
        CommitOutcome.Failed("commit", e.message ?: e.javaClass.simpleName)
    }
    onEach(item, outcome)
    item to outcome
}

/** Keeps the last commit result visible after the row refreshes; errors stay red until the next commit or merge. */
fun withCommitNote(note: RowStatus?, status: RowStatus): RowStatus = when {
    note == null -> status
    note.severity == Severity.ERROR -> RowStatus(note.text, Severity.ERROR, status.canMerge)
    else -> RowStatus("${note.text} · ${status.text}", status.severity, status.canMerge)
}

/** One line per repository for the notification after Commit All. */
fun commitReport(results: List<Pair<String, CommitOutcome>>): String = results.joinToString("\n") { (name, outcome) ->
    when (outcome) {
        is CommitOutcome.Committed -> "$name: committed ${outcome.hash ?: ""}".trimEnd()
        CommitOutcome.NothingToCommit -> "$name: nothing to commit"
        is CommitOutcome.Failed -> "$name: failed, ${outcome.message}"
    }
}

/** The confirmation shown above the message box. */
fun commitSummary(rows: List<Pair<String, LocalChanges>>, bypassHooks: Boolean): String {
    val lines = rows.joinToString("\n") { (name, changes) ->
        val untracked = if (changes.untracked > 0) ", ${changes.untracked} untracked" else ""
        "   $name  (${changes.total} change${if (changes.total == 1) "" else "s"}$untracked)"
    }
    val hooks = if (bypassHooks) "Git hooks are skipped (--no-verify)." else "Git hooks run as usual."
    return "Stage all changes and commit them in:\n$lines\n\n$hooks"
}
