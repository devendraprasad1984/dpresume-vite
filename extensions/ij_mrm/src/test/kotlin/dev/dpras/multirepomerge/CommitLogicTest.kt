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

class CommitLogicTest {

    // ---------- parsing and button state ----------

    @Test
    fun `counts tracked and untracked porcelain entries`() {
        val porcelain = " M src/a.kt\nM  src/b.kt\nA  new.kt\n?? notes.txt\n?? tmp/\n D gone.kt\n\n"
        assertEquals(LocalChanges(tracked = 4, untracked = 2), parsePorcelain(porcelain))
        assertEquals(6, parsePorcelain(porcelain).total)
        assertEquals(LocalChanges.NONE, parsePorcelain(""))
    }

    @Test
    fun `commit needs changes and a normal repository`() {
        val changes = LocalChanges(1, 0)
        assertTrue(canCommit(RepoState.NORMAL, changes))
        assertTrue(canCommit(RepoState.NORMAL, LocalChanges(0, 1)))
        assertFalse(canCommit(RepoState.NORMAL, LocalChanges.NONE))
        RepoState.entries.filter { it != RepoState.NORMAL }.forEach { assertFalse(it.name, canCommit(it, changes)) }
    }

    @Test
    fun `button shows the number of changes`() {
        assertEquals("Commit (3)", commitButtonText(LocalChanges(2, 1)))
        assertEquals("Commit", commitButtonText(LocalChanges.NONE))
    }

    @Test
    fun `reads the hash from git commit output`() {
        assertEquals("1a2b3c4", parseCommitHash("[feature/x 1a2b3c4] Fix thing\n 1 file changed"))
        assertEquals("9f8e7d6", parseCommitHash("[main (root-commit) 9f8e7d6] Initial"))
        assertNull(parseCommitHash("nothing here"))
    }

    @Test
    fun `null device depends on the OS`() {
        assertEquals("NUL", nullDevice("Windows 11"))
        assertEquals("/dev/null", nullDevice("Mac OS X"))
        assertEquals("/dev/null", nullDevice("Linux"))
    }

    // ---------- the commands we send ----------

    @Test
    fun `plan without bypass runs hooks`() {
        val plan = commitPlan("Fix login", bypassHooks = false, devNull = "/dev/null")
        assertEquals(listOf("add", "--all"), plan.stage.commandLine)
        assertEquals(listOf("diff", "--cached", "--quiet"), plan.checkStaged.commandLine)
        assertEquals(listOf("commit", "-m", "Fix login"), plan.commit.commandLine)
        assertTrue(plan.commit.env.isEmpty())
    }

    @Test
    fun `plan with bypass adds no-verify, a null hooks path and HUSKY=0`() {
        val plan = commitPlan("Fix login", bypassHooks = true, devNull = "/dev/null")
        assertEquals(
            listOf("-c", "core.hooksPath=/dev/null", "commit", "--no-verify", "-m", "Fix login"),
            plan.commit.commandLine,
        )
        assertEquals(mapOf("HUSKY" to "0"), plan.commit.env)
        // Staging never runs hooks, so it is the same either way.
        assertEquals(commitPlan("x", false).stage, plan.stage)
        assertEquals("core.hooksPath=NUL", commitPlan("x", true, devNull = "NUL").commit.config.single())
    }

    // ---------- runCommit with a fake git ----------

    private class FakeGit(private val responses: Map<String, GitResult>) : GitRunner {
        val calls = mutableListOf<GitInvocation>()
        override fun run(invocation: GitInvocation): GitResult {
            calls += invocation
            return responses[invocation.command] ?: GitResult(0, "", "")
        }
    }

    private val staged = GitResult(1, "", "")

    @Test
    fun `mock run without bypass sends a plain commit`() {
        val git = FakeGit(mapOf("diff" to staged, "commit" to GitResult(0, "[develop abc1234] Fix login\n", "")))
        val outcome = runCommit(git, "  Fix login\n\nbody  ", bypassHooks = false, devNull = "/dev/null")
        assertEquals(CommitOutcome.Committed("abc1234", "Fix login"), outcome)
        assertEquals(listOf("add", "diff", "commit"), git.calls.map { it.command })
        assertEquals(listOf("-m", "Fix login\n\nbody"), git.calls.last().params)
        assertFalse("--no-verify" in git.calls.last().params)
        assertTrue(git.calls.last().config.isEmpty())
    }

    @Test
    fun `mock run with bypass sends no-verify`() {
        val git = FakeGit(mapOf("diff" to staged, "commit" to GitResult(0, "[develop abc1234] Fix\n", "")))
        runCommit(git, "Fix", bypassHooks = true, devNull = "/dev/null")
        val commit = git.calls.last()
        assertEquals(listOf("--no-verify", "-m", "Fix"), commit.params)
        assertEquals(listOf("core.hooksPath=/dev/null"), commit.config)
        assertEquals("0", commit.env["HUSKY"])
    }

    @Test
    fun `nothing staged stops before commit`() {
        val git = FakeGit(mapOf("diff" to GitResult(0, "", "")))
        assertEquals(CommitOutcome.NothingToCommit, runCommit(git, "Fix", false))
        assertEquals(listOf("add", "diff"), git.calls.map { it.command })
    }

    @Test
    fun `empty message is rejected without calling git`() {
        val git = FakeGit(emptyMap())
        val outcome = runCommit(git, "   \n", false)
        assertTrue(outcome is CommitOutcome.Failed)
        assertTrue(git.calls.isEmpty())
    }

    @Test
    fun `failures report the step and the useful line`() {
        val addFails = FakeGit(mapOf("add" to GitResult(128, "", "hint: ignore me\nfatal: Unable to create index.lock")))
        assertEquals("add", (runCommit(addFails, "x", false) as CommitOutcome.Failed).step)
        assertEquals("fatal: Unable to create index.lock", (runCommit(addFails, "x", false) as CommitOutcome.Failed).message)

        val diffFails = FakeGit(mapOf("diff" to GitResult(128, "", "")))
        val diff = runCommit(diffFails, "x", false) as CommitOutcome.Failed
        assertEquals("diff", diff.step)
        assertEquals("git exited with code 128", diff.message)

        val hookOutput = "> lint-staged\n✖ eslint found 2 problems\nhusky - pre-commit script failed (code 1)"
        val hookFails = FakeGit(mapOf("diff" to staged, "commit" to GitResult(1, "", hookOutput)))
        val failed = runCommit(hookFails, "x", false) as CommitOutcome.Failed
        assertEquals("commit", failed.step)
        assertEquals("husky - pre-commit script failed (code 1)", failed.message)
        assertTrue(failed.detail.contains("eslint found 2 problems"))
    }

    // ---------- statuses, summaries, Commit All ----------

    @Test
    fun `statuses for each outcome`() {
        val ok = commitStatus(CommitOutcome.Committed("abc1234", "Fix"), false)
        assertEquals(RowStatus("Committed abc1234: Fix", Severity.OK, false), ok)
        assertEquals(Severity.INFO, commitStatus(CommitOutcome.NothingToCommit, false).severity)

        val hook = commitStatus(CommitOutcome.Failed("commit", "hook failed"), bypassHooks = false)
        assertEquals(Severity.ERROR, hook.severity)
        assertTrue(hook.text.contains("Bypass Git hooks"))
        assertFalse(commitStatus(CommitOutcome.Failed("commit", "hook failed"), bypassHooks = true).text.contains("Bypass"))
        assertFalse(commitStatus(CommitOutcome.Failed("add", "lock"), bypassHooks = false).text.contains("Bypass"))
    }

    @Test
    fun `commit note stays on the refreshed status`() {
        val fresh = RowStatus("Up to date", Severity.OK, true)
        assertEquals(fresh, withCommitNote(null, fresh))
        assertEquals(
            RowStatus("Committed abc1234: Fix · Up to date", Severity.OK, true),
            withCommitNote(RowStatus("Committed abc1234: Fix", Severity.OK, false), fresh),
        )
        assertEquals(RowStatus("Commit failed: x", Severity.ERROR, true), withCommitNote(RowStatus.error("Commit failed: x"), fresh))
    }

    @Test
    fun `summary lists repositories and the hook mode`() {
        val rows = listOf("web" to LocalChanges(2, 1), "cms" to LocalChanges(1, 0))
        val normal = commitSummary(rows, bypassHooks = false)
        assertTrue(normal.contains("web  (3 changes, 1 untracked)"))
        assertTrue(normal.contains("cms  (1 change)"))
        assertTrue(normal.endsWith("Git hooks run as usual."))
        assertTrue(commitSummary(rows, bypassHooks = true).endsWith("Git hooks are skipped (--no-verify)."))
    }

    @Test
    fun `commit all keeps going after a failure and reports each repository`() {
        val repos = mapOf(
            "web" to FakeGit(mapOf("diff" to staged, "commit" to GitResult(0, "[main 1111111] Fix\n", ""))),
            "cms" to FakeGit(mapOf("diff" to staged, "commit" to GitResult(1, "", "error: pre-commit hook failed"))),
            "docs" to FakeGit(mapOf("diff" to GitResult(0, "", ""))),
            "broken" to GitRunner { throw IllegalStateException("git not found") },
        )
        val seen = mutableListOf<String>()
        val results = commitEach(repos.keys.toList(), { repos.getValue(it) }, "Fix", bypassHooks = true, devNull = "/dev/null") { name, _ ->
            seen += name
        }
        assertEquals(listOf("web", "cms", "docs", "broken"), seen)
        assertEquals(CommitOutcome.Committed("1111111", "Fix"), results[0].second)
        assertEquals("error: pre-commit hook failed", (results[1].second as CommitOutcome.Failed).message)
        assertEquals(CommitOutcome.NothingToCommit, results[2].second)
        assertEquals("git not found", (results[3].second as CommitOutcome.Failed).message)
        // Every repository got the same bypass flags.
        listOf("web", "cms").forEach { assertTrue("--no-verify" in (repos.getValue(it) as FakeGit).calls.last().params) }
        assertEquals(
            "web: committed 1111111\ncms: failed, error: pre-commit hook failed\ndocs: nothing to commit\nbroken: failed, git not found",
            commitReport(results),
        )
    }

    // ---------- real git in temporary repositories ----------

    private val tempDirs = mutableListOf<File>()

    @After
    fun cleanUp() = tempDirs.forEach { it.deleteRecursively() }

    /** Runs the real git binary, isolated from the user's global config and hooks. */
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
    }

    private fun gitAvailable() = try {
        ProcessBuilder("git", "--version").start().waitFor() == 0
    } catch (e: Exception) {
        false
    }

    private fun newRepo(): Pair<File, ProcessGit> {
        assumeTrue("git is not installed", gitAvailable())
        assumeTrue("hook scripts need a POSIX shell", !System.getProperty("os.name").startsWith("Windows"))
        val dir = Files.createTempDirectory("commit-logic").toFile().also(tempDirs::add)
        val git = ProcessGit(dir)
        fun git(vararg args: String) = git.run(GitInvocation(args.first(), args.drop(1))).also {
            check(it.success) { "git ${args.joinToString(" ")} failed: ${it.stderr}" }
        }
        git("init", "-q", "-b", "main")
        git("config", "user.name", "Test")
        git("config", "user.email", "test@example.com")
        git("config", "commit.gpgsign", "false")
        File(dir, "README.md").writeText("hello\n")
        git("add", "README.md")
        git("commit", "-q", "--no-verify", "-m", "Initial")
        return dir to git
    }

    private fun hook(dir: File, name: String, body: String, hooksDir: String = ".git/hooks") {
        val file = File(dir, "$hooksDir/$name")
        file.parentFile.mkdirs()
        file.writeText("#!/bin/sh\n$body\n")
        file.setExecutable(true)
    }

    private fun ProcessGit.out(vararg args: String) = run(GitInvocation(args.first(), args.drop(1))).stdout.trim()

    @Test
    fun `real git commits tracked and untracked changes`() {
        val (dir, git) = newRepo()
        File(dir, "README.md").appendText("more\n")
        File(dir, "new.txt").writeText("new\n")
        assertEquals(LocalChanges(1, 1), parsePorcelain(git.out("status", "--porcelain", "--untracked-files=normal")))

        val outcome = runCommit(git, "Add files", bypassHooks = false)
        assertTrue(outcome.toString(), outcome is CommitOutcome.Committed)
        assertEquals(git.out("rev-parse", "--short", "HEAD").take(7), (outcome as CommitOutcome.Committed).hash!!.take(7))
        assertEquals("Add files", git.out("log", "-1", "--format=%s"))
        assertEquals("", git.out("status", "--porcelain"))
        assertEquals(CommitOutcome.NothingToCommit, runCommit(git, "Again", bypassHooks = false))
    }

    @Test
    fun `real git failing pre-commit hook blocks the commit, bypass commits anyway`() {
        val (dir, git) = newRepo()
        hook(dir, "pre-commit", "echo 'lint failed' >&2\nexit 1")
        File(dir, "README.md").appendText("change\n")

        val blocked = runCommit(git, "Blocked", bypassHooks = false)
        assertTrue(blocked.toString(), blocked is CommitOutcome.Failed)
        assertEquals("commit", (blocked as CommitOutcome.Failed).step)
        assertTrue(blocked.detail.contains("lint failed"))
        assertEquals("Initial", git.out("log", "-1", "--format=%s"))

        val bypassed = runCommit(git, "Bypassed", bypassHooks = true)
        assertTrue(bypassed.toString(), bypassed is CommitOutcome.Committed)
        assertEquals("Bypassed", git.out("log", "-1", "--format=%s"))
    }

    @Test
    fun `real git commit-msg hook is skipped by bypass`() {
        val (dir, git) = newRepo()
        hook(dir, "commit-msg", "grep -qE '^[A-Z]+-[0-9]+: ' \"$1\" || { echo 'needs a ticket' >&2; exit 1; }")
        File(dir, "README.md").appendText("change\n")

        assertTrue(runCommit(git, "no ticket", bypassHooks = false) is CommitOutcome.Failed)
        assertTrue(runCommit(git, "DISC-1: with ticket", bypassHooks = false) is CommitOutcome.Committed)
        File(dir, "README.md").appendText("again\n")
        assertTrue(runCommit(git, "no ticket", bypassHooks = true) is CommitOutcome.Committed)
    }

    @Test
    fun `real git bypass also skips husky hooks and post-commit`() {
        val (dir, git) = newRepo()
        // husky 9 layout: core.hooksPath=.husky/_ with scripts that honour HUSKY=0.
        git.run(GitInvocation("config", listOf("core.hooksPath", ".husky/_")))
        hook(dir, "pre-commit", "[ \"\$HUSKY\" = \"0\" ] && exit 0\necho 'husky - pre-commit script failed (code 1)' >&2\nexit 1", ".husky/_")
        hook(dir, "post-commit", "touch post-commit-ran", ".husky/_")
        File(dir, "README.md").appendText("change\n")

        val blocked = runCommit(git, "Blocked", bypassHooks = false) as CommitOutcome.Failed
        assertEquals("husky - pre-commit script failed (code 1)", blocked.message)

        assertTrue(runCommit(git, "Bypassed", bypassHooks = true) is CommitOutcome.Committed)
        // --no-verify alone would still run post-commit; the null hooks path skips it.
        assertFalse(File(dir, "post-commit-ran").exists())
    }

    @Test
    fun `real git commit all across repositories`() {
        val (webDir, web) = newRepo()
        val (cmsDir, cms) = newRepo()
        val (_, docs) = newRepo()
        hook(cmsDir, "pre-commit", "exit 1")
        File(webDir, "a.txt").writeText("a\n")
        File(cmsDir, "b.txt").writeText("b\n")
        val repos = mapOf("web" to web, "cms" to cms, "docs" to docs)

        val withHooks = commitEach(repos.keys.toList(), { repos.getValue(it) }, "Sync", bypassHooks = false).toMap()
        assertTrue(withHooks["web"] is CommitOutcome.Committed)
        assertTrue(withHooks["cms"] is CommitOutcome.Failed)
        assertEquals(CommitOutcome.NothingToCommit, withHooks["docs"])

        val bypassed = commitEach(listOf("cms"), { repos.getValue(it) }, "Sync", bypassHooks = true).toMap()
        assertTrue(bypassed["cms"] is CommitOutcome.Committed)
        assertEquals("Sync", cms.out("log", "-1", "--format=%s"))
    }
}
