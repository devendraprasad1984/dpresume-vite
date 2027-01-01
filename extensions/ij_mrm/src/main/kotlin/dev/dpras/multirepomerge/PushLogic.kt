package dev.dpras.multirepomerge

// Push flow, free of IntelliJ APIs like CommitLogic: git is reached through [GitRunner].

/** Where the current branch goes: its upstream, or a new branch of the same name that becomes the upstream. */
data class PushTarget(val remote: String, val remoteBranch: String, val setUpstream: Boolean, val urls: List<String> = emptyList()) {
    val display get() = "$remote/$remoteBranch"
}

/**
 * Picks the push target. With an upstream we push to it. Without one we create the same-named branch on "origin",
 * or on the only remote when there is exactly one; with several and no origin we don't guess.
 */
fun pushTarget(branch: String?, upstreamRemote: String?, upstreamBranch: String?, remotes: List<String>): PushTarget? {
    if (branch.isNullOrBlank()) return null
    if (!upstreamRemote.isNullOrBlank() && !upstreamBranch.isNullOrBlank()) return PushTarget(upstreamRemote, upstreamBranch, false)
    val remote = remotes.firstOrNull { it == "origin" } ?: remotes.singleOrNull() ?: return null
    return PushTarget(remote, branch, true)
}

/** A push needs a branch with a target, no merge or rebase running, and something new: commits ahead or no upstream yet. */
fun canPush(state: RepoState, target: PushTarget?, ahead: Int): Boolean =
    state == RepoState.NORMAL && target != null && (target.setUpstream || ahead > 0)

fun pushButtonText(target: PushTarget?, ahead: Int): String = when {
    target == null -> "Push"
    ahead > 0 -> "Push (↑$ahead)"
    target.setUpstream -> "Push (new)"
    else -> "Push"
}

/**
 * Hook bypass for push, mirroring commit: `--no-verify` skips pre-push, `core.hooksPath` at the null device skips any
 * other hook (reference-transaction, say), and `HUSKY=0` stops husky's scripts if one is still reached.
 */
fun pushInvocation(target: PushTarget, bypassHooks: Boolean, devNull: String = nullDevice()): GitInvocation {
    val params = buildList {
        add("--porcelain")
        if (bypassHooks) add("--no-verify")
        if (target.setUpstream) add("--set-upstream")
        add(target.remote)
        add("HEAD:refs/heads/${target.remoteBranch}")
    }
    return GitInvocation(
        command = "push",
        params = params,
        config = if (bypassHooks) listOf("core.hooksPath=$devNull") else emptyList(),
        env = if (bypassHooks) mapOf("HUSKY" to "0") else emptyMap(),
        urls = target.urls,
    )
}

sealed interface PushOutcome {
    data class Pushed(val target: String, val range: String?) : PushOutcome
    data object UpToDate : PushOutcome
    /** The remote has commits we don't: merge or pull first. */
    data class Rejected(val message: String, val detail: String = "") : PushOutcome
    data class Failed(val message: String, val detail: String = "") : PushOutcome
}

/** Pushes the current branch to [target]. Never forces. */
fun runPush(runner: GitRunner, target: PushTarget, bypassHooks: Boolean, devNull: String = nullDevice()): PushOutcome {
    val result = runner.run(pushInvocation(target, bypassHooks, devNull))
    val detail = listOf(result.stdout, result.stderr).filter { it.isNotBlank() }.joinToString("\n").trim()
    // --porcelain prints one "<flag>\t<from>:<to>\t<summary>" line per ref; "=" up to date, "!" rejected.
    val ref = result.stdout.lineSequence().map { it.split('\t') }.firstOrNull { it.size >= 3 && it[0].length == 1 }
    if (ref != null) {
        val summary = ref[2].trim()
        when (ref[0]) {
            "=" -> return PushOutcome.UpToDate
            "!" -> return PushOutcome.Rejected(
                Regex("""\[([^\]]+)]""").find(summary)?.groupValues?.get(1).orEmpty().ifBlank { "rejected" } + reason(result),
                detail,
            )
            " ", "*", "+" -> if (result.success) return PushOutcome.Pushed(target.display, summary.takeIf { ".." in it })
        }
    }
    if (result.success) return PushOutcome.Pushed(target.display, null)
    return PushOutcome.Failed(errorLine(result), detail)
}

private fun reason(result: GitResult): String =
    Regex("""\(([^)]+)\)""").find(result.stdout + "\n" + result.stderr)?.let { " (${it.groupValues[1]})" }.orEmpty()

private fun errorLine(result: GitResult): String {
    val lines = (result.stderr.lineSequence() + result.stdout.lineSequence())
        .map { it.trim() }
        .filter { it.isNotEmpty() && !it.startsWith("hint:") && it != "Done" && !it.startsWith("To ") }
        .toList()
    return lines.lastOrNull { it.startsWith("fatal:") || it.startsWith("error:") || it.startsWith("husky") }
        ?: lines.firstOrNull()
        ?: "git exited with code ${result.exitCode}"
}

fun pushStatus(outcome: PushOutcome, bypassHooks: Boolean): RowStatus = when (outcome) {
    is PushOutcome.Pushed -> RowStatus("Pushed to ${outcome.target}" + (outcome.range?.let { " ($it)" } ?: ""), Severity.OK, false)
    PushOutcome.UpToDate -> RowStatus("Already pushed", Severity.INFO, false)
    is PushOutcome.Rejected -> RowStatus.error("Push rejected: ${outcome.message}, merge or pull first")
    is PushOutcome.Failed -> RowStatus.error(
        "Push failed: ${outcome.message}" + if (!bypassHooks) " (if a hook rejected it, tick Bypass hooks on push)" else "",
    )
}

/** Pushes each item in turn; one failure doesn't stop the others. */
fun <T> pushEach(
    items: List<Pair<T, PushTarget>>,
    runnerFor: (T) -> GitRunner,
    bypassHooks: Boolean,
    devNull: String = nullDevice(),
    onEach: (T, PushOutcome) -> Unit = { _, _ -> },
): List<Pair<T, PushOutcome>> = items.map { (item, target) ->
    val outcome = try {
        runPush(runnerFor(item), target, bypassHooks, devNull)
    } catch (e: RuntimeException) {
        if (e.javaClass.name == "com.intellij.openapi.progress.ProcessCanceledException") throw e
        PushOutcome.Failed(e.message ?: e.javaClass.simpleName)
    }
    onEach(item, outcome)
    item to outcome
}

fun pushReport(results: List<Pair<String, PushOutcome>>): String = results.joinToString("\n") { (name, outcome) ->
    when (outcome) {
        is PushOutcome.Pushed -> "$name: pushed to ${outcome.target}"
        PushOutcome.UpToDate -> "$name: already pushed"
        is PushOutcome.Rejected -> "$name: rejected, ${outcome.message}"
        is PushOutcome.Failed -> "$name: failed, ${outcome.message}"
    }
}

/** The confirmation text before pushing. */
fun pushSummary(rows: List<Triple<String, PushTarget, Int>>, bypassHooks: Boolean): String {
    val lines = rows.joinToString("\n") { (name, target, ahead) ->
        val what = if (target.setUpstream) "new branch" else "$ahead commit${if (ahead == 1) "" else "s"}"
        "   $name  →  ${target.display}  ($what)"
    }
    val hooks = if (bypassHooks) "Git hooks are skipped (--no-verify)." else "Git hooks run as usual."
    return "Push to:\n$lines\n\n$hooks"
}
