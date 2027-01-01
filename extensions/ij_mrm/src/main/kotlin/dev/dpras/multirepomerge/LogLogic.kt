package dev.dpras.multirepomerge

// Pure logic for the Log tab, free of IntelliJ APIs so it can be unit-tested.

private const val FIELD = '\u001f'
private const val RECORD = '\u001e'

/** Which refs `git log` walks. */
enum class LogScope(val label: String, val revisions: List<String>) {
    CURRENT("Current branch", listOf("HEAD")),
    LOCAL("All local branches", listOf("--branches", "HEAD")),
    REMOTE("All remote branches", listOf("--remotes")),
    ALL("Local and remote", listOf("--branches", "--remotes", "--tags", "HEAD")),
    ;

    override fun toString() = label
}

data class LogEntry(
    val hash: String,
    val shortHash: String,
    val authorName: String,
    val authorEmail: String,
    val authorDate: String,
    val committerName: String,
    val refs: List<String>,
    val subject: String,
) {
    /** Local, remote or both, from the decorations; empty when no branch points at the commit. */
    fun refKind(remotes: Collection<String>): String {
            val branches = refs.filterNot { it.startsWith("tag:") }
            val remote = branches.any { ref -> remotes.any { ref.startsWith("$it/") } }
            val local = branches.any { ref -> remotes.none { ref.startsWith("$it/") } }
            return when {
                local && remote -> "local + remote"
                local -> "local"
                remote -> "remote"
                else -> ""
            }
    }

    fun matches(query: String): Boolean {
        val q = query.trim()
        if (q.isEmpty()) return true
        return listOf(hash, authorName, authorEmail, committerName, subject, refs.joinToString(" "), authorDate)
            .any { it.contains(q, ignoreCase = true) }
    }
}

/** Arguments for `git log` (without the command itself). */
fun logArguments(scope: LogScope, limit: Int): List<String> = listOf(
    "--date-order",
    "--date=iso-strict",
    "-n", limit.toString(),
    "--decorate=short",
    "--format=%H%x1f%h%x1f%an%x1f%ae%x1f%ad%x1f%cn%x1f%D%x1f%s%x1e",
) + scope.revisions + "--"

fun parseLog(output: String): List<LogEntry> = output.split(RECORD).mapNotNull { raw ->
    val parts = raw.trim('\n', '\r').split(FIELD)
    if (parts.size < 8 || parts[0].isBlank()) return@mapNotNull null
    LogEntry(
        hash = parts[0].trim(),
        shortHash = parts[1],
        authorName = parts[2],
        authorEmail = parts[3],
        authorDate = parts[4].replace('T', ' ').take(19),
        committerName = parts[5],
        refs = parts[6].split(", ").map { it.removePrefix("HEAD -> ").trim() }.filter { it.isNotEmpty() && it != "HEAD" },
        subject = parts.drop(7).joinToString(FIELD.toString()),
    )
}

/** File name for a saved patch, like `a1b2c3d-fix-the-thing.patch`. */
fun patchFileName(entry: LogEntry): String {
    val slug = entry.subject.lowercase().replace(Regex("[^a-z0-9]+"), "-").trim('-').take(50).trimEnd('-')
    return "${entry.shortHash}${if (slug.isEmpty()) "" else "-$slug"}.patch"
}

/** One file a commit touched, from `git show --name-status`. [oldPath] differs from [path] for renames and copies. */
data class ChangedFile(val status: Char, val path: String, val oldPath: String = path) {
    val label: String get() = if (oldPath != path) "$status  $oldPath → $path" else "$status  $path"
}

/** Git's empty tree, the "parent" of a root commit. */
const val EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"

/** Arguments for `git show` listing a commit's parents (first line) and changed files, diffed against the first parent. */
fun changedFilesArguments(hash: String): List<String> =
    listOf("--no-color", "--format=%P", "--name-status", "-M", "--first-parent", "-m", hash)

/** Parses [changedFilesArguments] output into the first parent (or [EMPTY_TREE]) and the files. */
fun parseChangedFiles(output: String): Pair<String, List<ChangedFile>> {
    val lines = output.lines()
    val parent = lines.firstOrNull()?.trim()?.split(' ')?.firstOrNull()?.takeIf { it.isNotEmpty() } ?: EMPTY_TREE
    val files = lines.drop(1).mapNotNull { line ->
        val parts = line.split('\t')
        if (parts.size < 2 || parts[0].isEmpty()) return@mapNotNull null
        val status = parts[0][0]
        if (parts.size >= 3 && (status == 'R' || status == 'C')) ChangedFile(status, parts[2], parts[1]) else ChangedFile(status, parts[1])
    }.distinct()
    return parent to files
}

/** Diff tools that need a terminal, which an IDE-launched process doesn't have. */
private val TERMINAL_TOOLS = setOf("vimdiff", "vimdiff1", "vimdiff2", "vimdiff3", "nvimdiff", "nvimdiff1", "nvimdiff2", "nvimdiff3", "emerge")

/**
 * How to launch `git difftool`: `--gui` when diff.guitool is set, plain when diff.tool is a GUI tool,
 * null when no usable tool is configured (the caller falls back to IntelliJ's diff viewer).
 */
fun difftoolMode(guiTool: String?, tool: String?): List<String>? = when {
    !guiTool.isNullOrBlank() && guiTool.trim() !in TERMINAL_TOOLS -> listOf("--gui")
    !tool.isNullOrBlank() && tool.trim() !in TERMINAL_TOOLS -> emptyList()
    else -> null
}

/** Full `git difftool` arguments for one file of a commit. */
fun difftoolArguments(mode: List<String>, parent: String, hash: String, file: ChangedFile): List<String> =
    listOf("difftool", "--no-prompt", "--no-symlinks") + mode + listOf("-M", parent, hash, "--") +
        listOf(file.oldPath, file.path).distinct()
