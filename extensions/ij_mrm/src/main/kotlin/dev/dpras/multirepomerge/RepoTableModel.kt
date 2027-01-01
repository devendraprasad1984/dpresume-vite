package dev.dpras.multirepomerge

import git4idea.repo.GitRepository
import javax.swing.table.AbstractTableModel

/** One table row. Fields are written on the EDT; background reloads only read [source]. */
internal class RepoRow(val repository: GitRepository) {
    val name: String = repository.root.name
    var checked = true
    @Volatile var source: String? = null
    var sources: List<String> = emptyList()
    var currentBranch = ""
    var counts: AheadBehind? = null
    var status: RowStatus = RowStatus.LOADING
    var merging = false
    var changes: LocalChanges = LocalChanges.NONE
    var canCommit = false
    var committing = false
    /** Result of the last commit, kept in the status until the next commit or merge. */
    var commitNote: RowStatus? = null
    var pushTarget: PushTarget? = null
    var pushAhead = 0
    var canPush = false
    var pushing = false

    val busy get() = merging || committing || pushing
}

/** What the per-row Push button shows. */
internal data class PushCell(val text: String, val enabled: Boolean)

/** What the per-row Commit button shows. */
internal data class CommitCell(val text: String, val enabled: Boolean)

internal class RepoTableModel(val rows: List<RepoRow>) : AbstractTableModel() {
    var onCheckedChanged: () -> Unit = {}
    var onSourceChanged: (RepoRow) -> Unit = {}

    override fun getRowCount() = rows.size

    override fun getColumnCount() = NAMES.size

    override fun getColumnName(column: Int) = NAMES[column]

    override fun getColumnClass(column: Int): Class<*> =
        if (column == CHECK) Boolean::class.javaObjectType else Any::class.java

    override fun isCellEditable(row: Int, column: Int) = column == CHECK || column == SOURCE

    override fun getValueAt(row: Int, column: Int): Any? {
        val r = rows[row]
        return when (column) {
            CHECK -> r.checked
            REPO -> r.name
            BRANCH -> r.currentBranch
            SOURCE -> r.source
            COUNTS -> formatAheadBehind(r.counts)
            STATUS -> r.status
            ACTION -> r.status.canMerge && !r.busy
            COMMIT -> CommitCell(commitButtonText(r.changes), r.canCommit && !r.busy)
            PUSH -> PushCell(pushButtonText(r.pushTarget, r.pushAhead), r.canPush && !r.busy)
            else -> null
        }
    }

    override fun setValueAt(value: Any?, row: Int, column: Int) {
        val r = rows[row]
        when (column) {
            CHECK -> {
                r.checked = value == true
                onCheckedChanged()
            }
            SOURCE -> {
                val source = (value as? String)?.trim()?.takeIf { it.isNotEmpty() }
                if (source != r.source) {
                    r.source = source
                    onSourceChanged(r)
                }
            }
        }
        fireTableRowsUpdated(row, row)
    }

    fun rowChanged(row: RepoRow) {
        val index = rows.indexOf(row)
        if (index >= 0) fireTableRowsUpdated(index, index)
    }

    companion object {
        const val CHECK = 0
        const val REPO = 1
        const val BRANCH = 2
        const val SOURCE = 3
        const val COUNTS = 4
        const val STATUS = 5
        const val ACTION = 6
        const val COMMIT = 7
        const val PUSH = 8
        private val NAMES = arrayOf("", "Repository", "Current branch", "Merge from", "Behind / ahead", "Status", "", "", "")
    }
}
