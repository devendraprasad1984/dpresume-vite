package dev.dpras.multirepomerge

// Pure logic, free of IntelliJ APIs, so it can be unit-tested without starting the platform.

const val DEFAULT_SOURCE = "origin/develop"

data class AheadBehind(val ahead: Int, val behind: Int)

/** Parses `git rev-list --left-right --count HEAD...<source>`, which prints "<ahead>\t<behind>". */
fun parseLeftRightCount(output: String): AheadBehind? {
    val parts = output.trim().split(Regex("\\s+"))
    if (parts.size != 2) return null
    val ahead = parts[0].toIntOrNull() ?: return null
    val behind = parts[1].toIntOrNull() ?: return null
    return AheadBehind(ahead, behind)
}

fun formatAheadBehind(counts: AheadBehind?): String = counts?.let { "↓${it.behind}   ↑${it.ahead}" } ?: "–"

enum class RepoState { NORMAL, DETACHED, MERGING, REBASING, OTHER_OPERATION }

enum class Severity { INFO, OK, WARNING, ERROR, BUSY }

data class RowStatus(val text: String, val severity: Severity, val canMerge: Boolean) {
    companion object {
        val LOADING = RowStatus("Checking…", Severity.BUSY, false)
        val MERGING = RowStatus("Merging…", Severity.BUSY, false)
        val COMMITTING = RowStatus("Committing…", Severity.BUSY, false)
        val PUSHING = RowStatus("Pushing…", Severity.BUSY, false)

        fun error(message: String) = RowStatus(message, Severity.ERROR, false)
    }
}

data class RepoSnapshot(
    val state: RepoState,
    val source: String?,
    val sourceExists: Boolean,
    val counts: AheadBehind?,
    val changedFiles: Int,
)

fun statusFor(snapshot: RepoSnapshot): RowStatus {
    val counts = snapshot.counts
    return when {
        snapshot.state == RepoState.DETACHED -> RowStatus("Detached HEAD: check out a branch first", Severity.WARNING, false)
        snapshot.state == RepoState.MERGING ->
            RowStatus("Merge in progress: use Git › Resolve Conflicts, or abort it", Severity.WARNING, false)
        snapshot.state == RepoState.REBASING -> RowStatus("Rebase in progress", Severity.WARNING, false)
        snapshot.state == RepoState.OTHER_OPERATION -> RowStatus("Cherry-pick or revert in progress", Severity.WARNING, false)
        snapshot.source.isNullOrBlank() -> RowStatus("Choose a branch to merge from", Severity.INFO, false)
        !snapshot.sourceExists -> RowStatus.error("'${snapshot.source}' not found: fetch, or pick another branch")
        counts == null -> RowStatus.error("Couldn't compare with '${snapshot.source}'")
        counts.behind == 0 -> RowStatus("Up to date with '${snapshot.source}'", Severity.OK, false)
        snapshot.changedFiles > 0 -> RowStatus(
            "${plural(counts.behind, "commit")} to merge · ${plural(snapshot.changedFiles, "local change")}, stashed if needed",
            Severity.WARNING,
            true,
        )
        else -> RowStatus("${plural(counts.behind, "commit")} to merge", Severity.INFO, true)
    }
}

private fun plural(count: Int, word: String) = if (count == 1) "1 $word" else "$count ${word}s"

/** Branch choices for one repository: the preferred one first, then remote branches, then local ones. */
fun orderSources(local: Collection<String>, remote: Collection<String>, preferred: String?): List<String> {
    val all = (remote.sorted() + local.sorted()).filterNot { it.endsWith("/HEAD") }.distinct()
    return if (preferred != null && preferred in all) listOf(preferred) + (all - preferred) else all
}

/** Rows merging the same branch run as one operation, so IntelliJ can roll them all back if one conflicts. */
fun <T> groupBySource(items: List<T>, source: (T) -> String?): Map<String, List<T>> =
    items.mapNotNull { item -> source(item)?.trim()?.takeIf { it.isNotEmpty() }?.let { it to item } }
        .groupBy({ it.first }, { it.second })

/** Shown under the table so Git roots skipped because they aren't in a loaded module don't vanish silently. */
fun hiddenRepositoriesNote(paths: Collection<String>): String? {
    if (paths.isEmpty()) return null
    val label = if (paths.size == 1) "1 Git repository is" else "${paths.size} Git repositories are"
    return "$label not listed because ${if (paths.size == 1) "it isn't" else "they aren't"} in a loaded module: " +
        paths.sorted().joinToString(", ") + ". Remove stale ones in Settings › Version Control › Directory Mappings."
}

data class RepoPlacement(val path: String, val inLoadedModule: Boolean, val inUnloadedModule: Boolean)

/**
 * Which repositories the Merge table lists (by path). Roots under an unloaded module are always hidden.
 * A root outside every module is hidden only when some other root is in a loaded module (a stray Directory Mapping);
 * when no root is in a module (plain folder projects, no module-managing plugin) all of them are listed.
 */
fun splitRepositories(repos: List<RepoPlacement>): Set<String> {
    val candidates = repos.filterNot { it.inUnloadedModule }
    val anyInModule = candidates.any { it.inLoadedModule }
    return candidates.filter { it.inLoadedModule || !anyInModule }.map { it.path }.toSet()
}
