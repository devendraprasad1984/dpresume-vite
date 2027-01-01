package dev.dpras.multirepomerge

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LogLogicTest {
    private val f = '\u001f'
    private val r = '\u001e'

    private fun record(hash: String, refs: String, subject: String) =
        "$hash$f${hash.take(7)}${f}Ann${f}ann@x.io${f}2026-12-01T10:20:30+05:30${f}Bob$f$refs$f$subject$r\n"

    @Test
    fun `parses records with refs and author`() {
        val out = record("a".repeat(40), "HEAD -> main, origin/main, tag: v1", "Fix it") + record("b".repeat(40), "", "Init")
        val entries = parseLog(out)
        assertEquals(2, entries.size)
        val first = entries[0]
        assertEquals("aaaaaaa", first.shortHash)
        assertEquals("Ann", first.authorName)
        assertEquals("2026-12-01 10:20:30", first.authorDate)
        assertEquals(listOf("main", "origin/main", "tag: v1"), first.refs)
        assertEquals("local + remote", first.refKind(listOf("origin")))
        assertEquals("", entries[1].refKind(listOf("origin")))
    }

    @Test
    fun `search matches hash, author, message and refs case-insensitively`() {
        val e = parseLog(record("abcdef1234".padEnd(40, '0'), "origin/feat", "Add LOGIN page")).single()
        assertTrue(e.matches("login"))
        assertTrue(e.matches("ABCDEF"))
        assertTrue(e.matches("ann@x"))
        assertTrue(e.matches("origin/feat"))
        assertTrue(e.matches("  "))
        assertFalse(e.matches("nope"))
        assertEquals("remote", e.refKind(listOf("origin")))
        assertEquals("local", e.refKind(emptyList()))
    }

    @Test
    fun `log arguments use the scope and limit`() {
        val args = logArguments(LogScope.REMOTE, 50)
        assertTrue(args.containsAll(listOf("-n", "50", "--remotes")))
        assertEquals("--", args.last())
    }

    @Test
    fun `patch file name is slugged`() {
        val e = parseLog(record("1234567".padEnd(40, '0'), "", "Fix: the THING!")).single()
        assertEquals("1234567-fix-the-thing.patch", patchFileName(e))
    }
}

class ChangedFilesTest {
    @Test
    fun `parses parent and name-status including renames`() {
        val (parent, files) = parseChangedFiles("p1 p2\n\nM\tsrc/a.kt\nR087\told.kt\tnew.kt\nA\tb.txt\n")
        assertEquals("p1", parent)
        assertEquals(listOf(ChangedFile('M', "src/a.kt"), ChangedFile('R', "new.kt", "old.kt"), ChangedFile('A', "b.txt")), files)
        assertEquals("R  old.kt → new.kt", files[1].label)
    }

    @Test
    fun `root commit diffs against the empty tree`() {
        assertEquals(EMPTY_TREE, parseChangedFiles("\n\nA\tREADME.md").first)
    }

    @Test
    fun `difftool mode prefers gui tool and skips terminal tools`() {
        assertEquals(listOf("--gui"), difftoolMode("meld", "vimdiff"))
        assertEquals(emptyList<String>(), difftoolMode(null, "bc"))
        assertEquals(null, difftoolMode("", "vimdiff"))
        assertEquals(null, difftoolMode(null, null))
    }

    @Test
    fun `difftool arguments include both paths for renames`() {
        val args = difftoolArguments(listOf("--gui"), "p", "h", ChangedFile('R', "new.kt", "old.kt"))
        assertEquals(listOf("difftool", "--no-prompt", "--no-symlinks", "--gui", "-M", "p", "h", "--", "old.kt", "new.kt"), args)
    }
}
