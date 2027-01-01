package dev.dpras.multirepomerge

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MergeLogicTest {
    private fun snapshot(
        state: RepoState = RepoState.NORMAL,
        source: String? = "origin/develop",
        sourceExists: Boolean = true,
        counts: AheadBehind? = AheadBehind(ahead = 3, behind = 12),
        changedFiles: Int = 0,
    ) = RepoSnapshot(state, source, sourceExists, counts, changedFiles)

    @Test
    fun `parses rev-list left-right count as ahead then behind`() {
        assertEquals(AheadBehind(ahead = 3, behind = 12), parseLeftRightCount("3\t12\n"))
        assertNull(parseLeftRightCount(""))
        assertNull(parseLeftRightCount("fatal: bad revision"))
    }

    @Test
    fun `a branch with incoming commits can be merged`() {
        val status = statusFor(snapshot())
        assertTrue(status.canMerge)
        assertEquals("12 commits to merge", status.text)
    }

    @Test
    fun `local changes still allow a merge but warn that they may be stashed`() {
        val status = statusFor(snapshot(counts = AheadBehind(0, 1), changedFiles = 2))
        assertTrue(status.canMerge)
        assertEquals(Severity.WARNING, status.severity)
        assertEquals("1 commit to merge · 2 local changes, stashed if needed", status.text)
    }

    @Test
    fun `nothing to merge, a missing source, or an operation in progress blocks the merge`() {
        assertFalse(statusFor(snapshot(counts = AheadBehind(5, 0))).canMerge)
        assertFalse(statusFor(snapshot(sourceExists = false, counts = null)).canMerge)
        assertFalse(statusFor(snapshot(counts = null)).canMerge)
        assertFalse(statusFor(snapshot(source = " ")).canMerge)
        RepoState.entries.filter { it != RepoState.NORMAL }.forEach { state ->
            assertFalse("$state must block a merge", statusFor(snapshot(state = state)).canMerge)
        }
    }

    @Test
    fun `orders sources with the preferred branch first, remotes before locals, without HEAD`() {
        val ordered = orderSources(
            local = listOf("feature", "develop"),
            remote = listOf("origin/main", "origin/HEAD", "origin/develop"),
            preferred = "origin/develop",
        )
        assertEquals(listOf("origin/develop", "origin/main", "develop", "feature"), ordered)
        assertEquals(listOf("origin/main", "develop"), orderSources(listOf("develop"), listOf("origin/main"), "missing"))
    }

    @Test
    fun `groups rows by source and skips rows without one`() {
        val rows = listOf("a" to "origin/develop", "b" to "origin/main", "c" to "origin/develop", "d" to " ", "e" to null)
        assertEquals(
            mapOf("origin/develop" to listOf("a", "c"), "origin/main" to listOf("b")),
            groupBySource(rows) { it.second }.mapValues { (_, group) -> group.map { it.first } },
        )
    }

    @Test
    fun `no note when every repository is in a loaded module`() {
        assertNull(hiddenRepositoriesNote(emptyList()))
    }

    @Test
    fun `hidden repositories are named, sorted, and counted`() {
        assertEquals(
            "1 Git repository is not listed because it isn't in a loaded module: ~/dp/adobe-gc-web/giftcards-web-app. " +
                "Remove stale ones in Settings › Version Control › Directory Mappings.",
            hiddenRepositoriesNote(listOf("~/dp/adobe-gc-web/giftcards-web-app")),
        )
        val note = hiddenRepositoriesNote(listOf("~/b", "~/a"))!!
        assertTrue(note.startsWith("2 Git repositories are not listed because they aren't in a loaded module: ~/a, ~/b."))
    }

    @Test
    fun `repositories outside modules are listed when nothing is module-managed`() {
        val plain = listOf(RepoPlacement("/a", false, false), RepoPlacement("/b", false, false))
        assertEquals(setOf("/a", "/b"), splitRepositories(plain))
        val mixed = listOf(RepoPlacement("/a", true, false), RepoPlacement("/stray", false, false), RepoPlacement("/u", false, true))
        assertEquals(setOf("/a"), splitRepositories(mixed))
        assertEquals(emptySet<String>(), splitRepositories(listOf(RepoPlacement("/u", false, true))))
    }
}
