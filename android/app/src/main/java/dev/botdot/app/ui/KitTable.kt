package dev.botdot.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.botdot.app.data.Block
import dev.botdot.app.data.KitTable
import dev.botdot.app.data.TableCell
import dev.botdot.app.data.TableSort
import dev.botdot.app.data.tr

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun KitTableView(b: Block) {
    val p = LocalPaper.current
    // What the owner chose stays when the table is drawn again with new rows (a live value, the Board's refresh).
    var query by rememberSaveable { mutableStateOf("") }
    var filter by rememberSaveable { mutableStateOf("") }
    var page by rememberSaveable { mutableIntStateOf(0) }
    var sortCol by rememberSaveable { mutableIntStateOf(-1) }
    var sortDir by rememberSaveable { mutableStateOf("asc") }
    val sort = if (sortCol >= 0) TableSort(sortCol, sortDir) else null
    val v = remember(b, sort, query, filter, page) { KitTable.view(b, sort, query, filter, page) }
    Column(verticalArrangement = Arrangement.spacedBy(Space.s12)) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(Space.s12), verticalArrangement = Arrangement.spacedBy(Space.s8), itemVerticalAlignment = Alignment.CenterVertically) {
            b.text?.let { Text(it, color = p.text, fontSize = Type.s14, fontWeight = FontWeight.SemiBold) }
            Text("${b.rows.size}", color = p.faint, fontSize = Type.s12, fontFamily = FontFamily.Monospace)
        }
        if (b.search) BasicTextField(query, { query = it; page = 0 }, singleLine = true, textStyle = TextStyle(color = p.text, fontSize = Type.s14), cursorBrush = SolidColor(p.text),
            modifier = Modifier.fillMaxWidth().background(p.raise2, Radius.pill).padding(horizontal = Space.s16, vertical = Space.s8),
            decorationBox = { inner -> if (query.isEmpty()) Text(tr("Search"), color = p.faint, fontSize = Type.s14); inner() })
        b.filter?.let { f ->
            val on = f.options.firstOrNull { it.equals(filter, ignoreCase = true) }.orEmpty()
            FlowRow(Modifier.background(p.raise2, Radius.pill).padding(Space.s4), horizontalArrangement = Arrangement.spacedBy(Space.s4)) {
                (listOf("") + f.options).forEach { o ->
                    Text(o.ifEmpty { tr("All") }, color = if (o.equals(on, ignoreCase = true)) p.text else p.muted, fontSize = Type.s12,
                        modifier = Modifier.clip(Radius.pill).background(if (o.equals(on, ignoreCase = true)) p.sunk else androidx.compose.ui.graphics.Color.Transparent)
                            .clickable { filter = o; page = 0 }.padding(horizontal = Space.s12, vertical = Space.s4))
                }
            }
        }
        when {
            b.rows.isEmpty() -> Text(tr("No rows"), color = p.faint, fontSize = Type.s14)
            v.matching == 0 -> Text(tr("Nothing matches"), color = p.faint, fontSize = Type.s14)
            else -> BoxWithConstraints {
                if (maxWidth < 560.dp) TableList(b, v) else TableGrid(b, v) { col -> KitTable.next(sort ?: b.sort, col).let { sortCol = it.column; sortDir = it.dir; page = 0 } }
            }
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(KitTable.count(v), color = p.faint, fontSize = Type.s12, modifier = Modifier.weight(1f))
            if (v.pages > 1) {
                Text("‹", color = if (v.page > 0) p.text else p.faint, fontSize = Type.s16, modifier = Modifier.clickable(enabled = v.page > 0) { page = v.page - 1 }.padding(horizontal = Space.s12))
                Text("${v.page + 1} / ${v.pages}", color = p.faint, fontSize = Type.s12, fontFamily = FontFamily.Monospace)
                Text("›", color = if (v.page < v.pages - 1) p.text else p.faint, fontSize = Type.s16, modifier = Modifier.clickable(enabled = v.page < v.pages - 1) { page = v.page + 1 }.padding(horizontal = Space.s12))
            }
        }
    }
}

private val RIGHT = setOf("number", "date")

@Composable
private fun TableGrid(b: Block, v: KitTable.View, onSort: (Int) -> Unit) {
    val p = LocalPaper.current
    val weight = { i: Int -> if (i == 0) 2f else 1f }
    Column {
        Row(Modifier.fillMaxWidth()) {
            b.head.forEachIndexed { i, h ->
                val on = v.sort?.column == i
                val arrow = if (!on) "" else if (v.sort?.dir == "desc") " ▼" else " ▲"
                Text(h.label + arrow, color = if (on) p.text else p.faint, fontSize = Type.s12, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    textAlign = if (h.type in RIGHT) TextAlign.End else TextAlign.Start,
                    modifier = Modifier.weight(weight(i)).clickable { onSort(i) }.padding(horizontal = Space.s12, vertical = Space.s8))
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(p.line2))
        v.rows.forEach { r ->
            Row(Modifier.fillMaxWidth().padding(vertical = Space.s4), verticalAlignment = Alignment.CenterVertically) {
                b.head.forEachIndexed { i, h ->
                    Box(Modifier.weight(weight(i)).padding(horizontal = Space.s12, vertical = Space.s8), contentAlignment = if (h.type in RIGHT) Alignment.CenterEnd else Alignment.CenterStart) {
                        TableCellView(r.getOrNull(i) ?: TableCell(), h.type, soft = i > 0)
                    }
                }
            }
            Box(Modifier.fillMaxWidth().height(1.dp).background(p.line))
        }
    }
}

@Composable
private fun TableList(b: Block, v: KitTable.View) {
    val p = LocalPaper.current
    val (ref, stat) = KitTable.listColumns(b)
    Column {
        v.rows.forEach { r ->
            Row(Modifier.fillMaxWidth().padding(vertical = Space.s12), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s12)) {
                Column(Modifier.weight(1f)) {
                    Text(r.firstOrNull()?.text.orEmpty(), color = p.text, fontSize = Type.s14)
                    ref?.let { i -> r.getOrNull(i)?.takeIf { it.text.isNotEmpty() }?.let { TableCellView(it, "ref", soft = false, small = true) } }
                }
                stat?.let { i -> r.getOrNull(i)?.takeIf { it.text.isNotEmpty() }?.let { KitStatus(Block(type = "status", text = it.text, level = it.level)) } }
            }
            Box(Modifier.fillMaxWidth().height(1.dp).background(p.line))
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TableCellView(c: TableCell, type: String, soft: Boolean, small: Boolean = false) {
    val p = LocalPaper.current
    if (c.text.isEmpty()) return
    when (type) {
        "status" -> KitStatus(Block(type = "status", text = c.text, level = c.level))
        "ref" -> {
            val uri = LocalUriHandler.current
            val refs = c.refs.ifEmpty { listOf(dev.botdot.app.data.TableRef(c.text)) }
            FlowRow(itemVerticalAlignment = Alignment.CenterVertically) {
                refs.forEachIndexed { i, r ->
                    if (i > 0) Text(" · ", color = p.faint, fontSize = if (small) Type.s12 else Type.s12, fontFamily = FontFamily.Monospace)
                    val url = r.url?.takeIf { it.startsWith("https://") || it.startsWith("http://") }
                    Text(r.text, color = p.mentionText, fontSize = if (small) Type.s12 else Type.s12, fontFamily = FontFamily.Monospace,
                        modifier = if (url != null) Modifier.clickable { runCatching { uri.openUri(url) } } else Modifier)
                }
            }
        }
        else -> Text(c.text, color = if (soft) p.muted else p.text, fontSize = if (soft) Type.s12 else Type.s14)
    }
}
