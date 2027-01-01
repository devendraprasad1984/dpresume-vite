package dev.dpras.multirepomerge

import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.openapi.ui.ValidationInfo
import com.intellij.ui.components.JBCheckBox
import com.intellij.ui.components.JBTextArea
import com.intellij.ui.dsl.builder.Align
import com.intellij.ui.dsl.builder.panel
import com.intellij.util.ui.JBUI
import java.awt.Component
import javax.swing.JComponent

/** Asks for the commit message, shows which repositories are committed, and lets the user change the hook bypass. */
internal class CommitMessageDialog(
    project: Project,
    parent: Component,
    private val rows: List<Pair<String, LocalChanges>>,
    initialMessage: String,
    bypassHooks: Boolean,
) : DialogWrapper(project, parent, false, IdeModalityType.IDE) {

    private val messageArea = JBTextArea(initialMessage, 5, 60).apply {
        lineWrap = true
        wrapStyleWord = true
    }
    private val bypassBox = JBCheckBox("Bypass Git hooks (--no-verify)", bypassHooks)
    private val summaryLabel = com.intellij.ui.components.JBLabel()

    val message: String get() = messageArea.text.trim()
    val bypassHooks: Boolean get() = bypassBox.isSelected

    init {
        title = if (rows.size == 1) "Commit ${rows.single().first}" else "Commit ${rows.size} Repositories"
        setOKButtonText("Commit")
        bypassBox.addActionListener { updateSummary() }
        updateSummary()
        init()
    }

    private fun updateSummary() {
        summaryLabel.text = "<html>" + commitSummary(rows, bypassBox.isSelected)
            .replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            .replace("\n", "<br>").replace("   ", "&nbsp;&nbsp;&nbsp;") + "</html>"
    }

    override fun createCenterPanel(): JComponent = panel {
        row { cell(summaryLabel) }
        row("Message:") {}
        row { scrollCell(messageArea).align(Align.FILL) }.resizableRow()
        row { cell(bypassBox) }
    }.apply { preferredSize = JBUI.size(560, 320) }

    override fun getPreferredFocusedComponent(): JComponent = messageArea

    override fun doValidate(): ValidationInfo? =
        if (message.isEmpty()) ValidationInfo("Enter a commit message", messageArea) else null
}
