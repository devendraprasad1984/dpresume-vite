package dev.dpras.multirepomerge

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files
import java.util.concurrent.TimeUnit

class PushLogicTest {

    // ---------- target and button state ----------

    @Test
    fun `upstream wins, otherwise origin or the only remote gets a new branch`() {
        assertEquals(PushTarget("upstream", "dev", false), pushTarget("feature", "upstream", "dev", listOf("origin", "upstream")))
        assertEquals(PushTarget("origin", "feature", true), pushTarget("feature", null, null, listOf("fork", "origin")))
        assertEquals(PushTarget("fork", "feature", true), pushTarget("feature", null, null, listOf("fork")))
        assertNull(pushTarget("feature", null, null, listOf("a", "b")))
        assertNull(pushTarget("feature", null, null, emptyList()))
        assertNull(pushTarget(null, "origin", "main", listOf("origin")))
    }

    @Test
    fun `push needs a normal repository and something to send`() {
        val tracked = PushTarget("origin", "main", false)
        val fresh = PushTarget("origin", "feature", true)
        assertTrue(canPush(RepoState.NORMAL, tracked, 2))
        assertFalse(canPush(RepoState.NORMAL, tracked, 0))
        assertTrue(canPush(RepoState.NORMAL, fresh, 0))
        assertFalse(canPush(RepoState.NORMAL, null, 3))
        RepoState.entries.filter { it != RepoState.NORMAL }.forEach { assertFalse(it.name, canPush(it, tracked, 1)) }
    }

    @Test
    fun `button text`() {
        assertEquals("Push (↑2)", pushButtonText(PushTarget("origin", "main", false), 2))
        assertEquals("Push (new)", pushButtonText(PushTarget("origin", "f", true), 0))
        assertEquals("Push", pushButtonText(PushTarget("origin", "main", false), 0))
        assertEquals("Push", pushButtonText(null, 0))
    }

    // ---------- the command we send ----------

    @Test
    fun `push without bypass runs hooks and never forces`() {
        val inv = pushInvocation(PushTarget("origin", "main", false, listOf("git@host:r.git")), bypassHooks = false, devNull = "/dev/null")
        assertEquals(listOf("push", "--porcelain", "origin", "HEAD:refs/heads/main"), inv.commandLine)
        assertTrue(inv.env.isEmpty())
        assertEquals(listOf("git@host:r.git"), inv.urls)
        assertFalse(inv.commandLine.any { it.startsWith("--force") || it.startsWith("+") })
    }

    @Test
    fun `push with bypass adds no-verify, a null hooks path and HUSKY=0, new branch sets upstream`() {
        val inv = pushInvocation(PushTarget("origin", "feature", true), bypassHooks = true, devNull = "NUL")
        assertEquals(
            listOf("-c", "core.hooksPath=NUL", "push", "--porcelain", "--no-verify", "--set-upstream", "origin", "HEAD:refs/heads/feature"),
            inv.commandLine,
        )
        assertEquals(mapOf("HUSKY" to "0"), inv.env)
    }

    // ---------- outcomes from canned git output ----------

    private fun canned(exit: Int, stdout: String, stderr: String = "") = GitRunner { GitResult(exit, stdout, stderr) }
    private val main = PushTarget("origin", "main", false)

    @Test
    fun `parses porcelain results`() {
        assertEquals(
            PushOutcome.Pushed("origin/main", "1a2b3c4..5d6e7f8"),
            runPush(canned(0, "To git@host:r.git\n \trefs/heads/main:refs/heads/main\t1a2b3c4..5d6e7f8\nDone\n"), main, false),
        )
        assertEquals(
            PushOutcome.Pushed("origin/main", null),
            runPush(canned(0, "To x\n*\tHEAD:refs/heads/main\t[new branch]\nDone\n"), main, false),
        )
        assertEquals(PushOutcome.UpToDate, runPush(canned(0, "To x\n=\tHEAD:refs/heads/main\t[up to date]\nDone\n"), main, false))
        val rejected = runPush(canned(1, "To x\n!\tHEAD:refs/heads/main\t[rejected] (fetch first)\nDone\n", "error: failed to push some refs"), main, false)
        assertTrue(rejected is PushOutcome.Rejected)
        assertEquals("rejected (fetch first)", (rejected as PushOutcome.Rejected).message)
    }

    @Test
    fun `hook and connection failures keep the useful line`() {
        val hook = runPush(canned(1, "", "husky - pre-push script failed (code 1)\nerror: failed to push some refs to 'x'"), main, false)
        assertEquals(PushOutcome.Failed("error: failed to push some refs to 'x'", "husky - pre-push script failed (code 1)\nerror: failed to push some refs to 'x'"), hook)
        val net = runPush(canned(128, "", "fatal: Could not read from remote repository."), main, false)
        assertEquals("fatal: Could not read from remote repository.", (net as PushOutcome.Failed).message)
    }

    @Test
    fun `statuses, report and summary`() {
        assertEquals(RowStatus("Pushed to origin/main (a..b)", Severity.OK, false), pushStatus(PushOutcome.Pushed("origin/main", "a..b"), false))
        assertEquals(Severity.INFO, pushStatus(PushOutcome.UpToDate, false).severity)
        assertTrue(pushStatus(PushOutcome.Rejected("rejected"), false).text.contains("merge or pull first"))
        assertTrue(pushStatus(PushOutcome.Failed("x"), false).text.contains("Bypass hooks on push"))
        assertFalse(pushStatus(PushOutcome.Failed("x"), true).text.contains("Bypass"))
        assertEquals(
            "a: pushed to origin/main\nb: already pushed\nc: rejected, r\nd: failed, f",
            pushReport(listOf("a" to PushOutcome.Pushed("origin/main", null), "b" to PushOutcome.UpToDate, "c" to PushOutcome.Rejected("r"), "d" to PushOutcome.Failed("f"))),
        )
        val summary = pushSummary(listOf(Triple("web", main, 1), Triple("api", PushTarget("origin", "f", true), 0)), true)
        assertTrue(summary.contains("web  →  origin/main  (1 commit)"))
        assertTrue(summary.contains("api  →  origin/f  (new branch)"))
        assertTrue(summary.contains("skipped"))
    }

    @Test
    fun `push each keeps going after a failure`() {
        val seen = mutableListOf<String>()
        val results = pushEach(
            items = listOf("a" to main, "b" to main, "c" to main),
            runnerFor = { name -> if (name == "b") throw IllegalStateException("boom") else canned(0, "To x\n \tHEAD:refs/heads/main\ta..b\n") },
            bypassHooks = false,
        ) { name, _ -> seen += name }
        assertEquals(listOf("a", "b", "c"), seen)
        assertEquals(PushOutcome.Failed("boom"), results[1].second)
        assertTrue(results[2].second is PushOutcome.Pushed)
    }

    // ---------- real git against a local bare remote ----------

    private val tempDirs = mutableListOf<File>()

    @After
    fun cleanUp() = tempDirs.forEach { it.deleteRecursively() }

    private class ProcessGit(private val dir: File) : GitRunner {
        override fun run(invocation: GitInvocation): GitResult {
            val process = ProcessBuilder(listOf("git") + invocation.commandLine).directory(dir).apply {
                environment()["GIT_CONFIG_GLOBAL"] = nullDevice()
                environment()["GIT_CONFIG_NOSYSTEM"] = "1"
                environment().remove("HUSKY")
                environment().putAll(invocation.env)
            }.start()
            val stdout = process.inputStream.bufferedReader().readText()
            val stderr = process.errorStream.bufferedReader().readText()
            check(process.waitFor(30, TimeUnit.SECONDS)) { "git timed out" }
            return GitResult(process.exitValue(), stdout, stderr)
        }

        fun ok(vararg args: String): String = run(GitInvocation(args.first(), args.drop(1))).also {
            check(it.success) { "git ${args.joinToString(" ")} failed: ${it.stderr}" }
        }.stdout.trim()
    }

    private fun gitAvailable() = try {
        ProcessBuilder("git", "--version").start().waitFor() == 0
    } catch (e: Exception) {
        false
    }

    private fun tempDir() = Files.createTempDirectory("push-logic").toFile().also(tempDirs::add)

    /** A clone of a bare "origin", with main pushed and tracked. Returns the clone, its git and the bare remote's git. */
    private fun cloneWithRemote(): Triple<File, ProcessGit, ProcessGit> {
        assumeTrue("git is not installed", gitAvailable())
        assumeTrue("hook scripts need a POSIX shell", !System.getProperty("os.name").startsWith("Windows"))
        val bare = tempDir()
        val remote = ProcessGit(bare).apply { ok("init", "-q", "--bare", "-b", "main") }
        val dir = tempDir()
        val git = ProcessGit(dir)
        git.ok("init", "-q", "-b", "main")
        git.ok("config", "user.name", "Test")
        git.ok("config", "user.email", "test@example.com")
        git.ok("config", "commit.gpgsign", "false")
        git.ok("remote", "add", "origin", bare.absolutePath)
        File(dir, "README.md").writeText("hello\n")
        git.ok("add", "README.md")
        git.ok("commit", "-q", "-m", "Initial")
        git.ok("push", "-q", "-u", "origin", "main")
        return Triple(dir, git, remote)
    }

    private fun commitFile(dir: File, git: ProcessGit, name: String) {
        File(dir, name).writeText(name)
        git.ok("add", name)
        git.ok("commit", "-q", "--no-verify", "-m", "Add $name")
    }

    private fun hook(dir: File, name: String, body: String, hooksDir: String = ".git/hooks") {
        val file = File(dir, "$hooksDir/$name")
        file.parentFile.mkdirs()
        file.writeText("#!/bin/sh\n$body\n")
        file.setExecutable(true)
    }

    @Test
    fun `real git pushes to the upstream, then reports up to date`() {
        val (dir, git, remote) = cloneWithRemote()
        commitFile(dir, git, "a.txt")
        val outcome = runPush(git, main, bypassHooks = false)
        assertTrue(outcome.toString(), outcome is PushOutcome.Pushed)
        assertEquals(git.ok("rev-parse", "HEAD"), remote.ok("rev-parse", "main"))
        assertEquals(PushOutcome.UpToDate, runPush(git, main, bypassHooks = false))
    }

    @Test
    fun `real git failing pre-push hook blocks the push, bypass pushes anyway`() {
        val (dir, git, remote) = cloneWithRemote()
        hook(dir, "pre-push", "echo 'pre-push: tests failed' >&2; exit 1")
        commitFile(dir, git, "a.txt")
        val before = remote.ok("rev-parse", "main")

        val blocked = runPush(git, main, bypassHooks = false)
        assertTrue(blocked.toString(), blocked is PushOutcome.Failed)
        assertTrue((blocked as PushOutcome.Failed).detail.contains("pre-push: tests failed"))
        assertEquals(before, remote.ok("rev-parse", "main"))

        assertTrue(runPush(git, main, bypassHooks = true) is PushOutcome.Pushed)
        assertEquals(git.ok("rev-parse", "HEAD"), remote.ok("rev-parse", "main"))
    }

    @Test
    fun `real git bypass also skips a husky pre-push hook`() {
        val (dir, git, remote) = cloneWithRemote()
        git.ok("config", "core.hooksPath", ".husky/_")
        // Like husky's generated wrapper: honours HUSKY=0, otherwise runs the user's failing script.
        hook(dir, "pre-push", "[ \"\$HUSKY\" = \"0\" ] && exit 0\necho 'husky - pre-push script failed (code 1)' >&2; exit 1", ".husky/_")
        commitFile(dir, git, "a.txt")
        assertTrue(runPush(git, main, bypassHooks = false) is PushOutcome.Failed)
        assertTrue(runPush(git, main, bypassHooks = true) is PushOutcome.Pushed)
        assertEquals(git.ok("rev-parse", "HEAD"), remote.ok("rev-parse", "main"))
    }

    @Test
    fun `real git new branch is created and tracked`() {
        val (dir, git, remote) = cloneWithRemote()
        git.ok("checkout", "-q", "-b", "feature/x")
        commitFile(dir, git, "b.txt")
        val target = pushTarget("feature/x", null, null, listOf("origin"))!!
        assertTrue(runPush(git, target, bypassHooks = false) is PushOutcome.Pushed)
        assertEquals(git.ok("rev-parse", "HEAD"), remote.ok("rev-parse", "feature/x"))
        assertEquals("origin/feature/x", git.ok("rev-parse", "--abbrev-ref", "@{upstream}"))
    }

    @Test
    fun `real git rejects a non fast forward and never forces`() {
        val (dir, git, remote) = cloneWithRemote()
        // Someone else pushes first.
        val other = tempDir()
        val otherGit = ProcessGit(other)
        otherGit.ok("clone", "-q", remote.ok("rev-parse", "--absolute-git-dir"), ".")
        otherGit.ok("config", "user.name", "Other")
        otherGit.ok("config", "user.email", "o@example.com")
        commitFile(other, otherGit, "theirs.txt")
        otherGit.ok("push", "-q", "origin", "main")
        val theirs = remote.ok("rev-parse", "main")

        commitFile(dir, git, "mine.txt")
        val outcome = runPush(git, main, bypassHooks = true)
        assertTrue(outcome.toString(), outcome is PushOutcome.Rejected)
        assertEquals(theirs, remote.ok("rev-parse", "main"))
    }

    @Test
    fun `real git push all across repositories`() {
        val repos = List(3) { cloneWithRemote() }
        hook(repos[1].first, "pre-push", "exit 1")
        repos.forEachIndexed { i, (dir, git, _) -> if (i != 2) commitFile(dir, git, "f$i.txt") }
        val results = pushEach(repos.map { it to main }, { it.second }, bypassHooks = false)
        assertTrue(results[0].second is PushOutcome.Pushed)
        assertTrue(results[1].second is PushOutcome.Failed)
        assertEquals(PushOutcome.UpToDate, results[2].second)
    }
}
