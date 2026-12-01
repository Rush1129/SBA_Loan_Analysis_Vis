/* Risk Atlas hover effects for Plotly charts (see DESIGN.md › Hover). Dash loads every
   file in assets/ automatically.

   - Donut slices: the hovered slice thickens in its own colour (no white outline), lifts
     with a soft shadow tinted with its own colour, the other slices fade, and the centre label
     (an annotation named "center") shows that slice's share and count.
   - Map regions (choropleth): the hovered state grows around its own centre and lifts
     with a drop shadow (no outline).
   - Tooltip card on every chart: a trace with meta="sba-tooltip" carries ready-made HTML per
     point in `text` (and hoverinfo="none", so Plotly's own label stays hidden). Every other
     trace keeps its hovertemplate; its Plotly label is hidden by style.css and its text is
     re-drawn here as the same card. The card follows the cursor and flips to stay on screen;
     style.css styles it (.sba-tip).

   Plotly draws these shapes itself (map paths even have pointer-events: none) and re-applies
   their inline styles when it redraws, so CSS :hover can't drive this. Instead this hooks
   Plotly's own hover events and toggles classes (.sba-lift / .sba-dim) that style.css styles
   with !important. */
(function () {
  "use strict";

  function addClass(el, cls, undo) {
    el.classList.add(cls);
    undo.push(function () { el.classList.remove(cls); });
  }

  function setCenter(gd, index, text) {
    var anns = (gd.layout && gd.layout.annotations) || [];
    if (!window.Plotly || index == null || !anns[index]) return null;
    var upd = {};
    upd["annotations[" + index + "].text"] = text;
    return window.Plotly.relayout(gd, upd);
  }

  function clear(gd) {
    var h = gd._sbaHover;
    gd._sbaHover = null;
    if (!h) return;
    h.undo.forEach(function (fn) { fn(); });
    if (h.center != null) setCenter(gd, h.center, h.centerText);
  }

  function liftSlice(gd, pt, undo) {
    var hit = null;
    var others = [];
    gd.querySelectorAll(".pielayer .trace").forEach(function (t) {
      var cd = t.__data__;
      if (!cd || !cd[0] || !cd[0].trace || cd[0].trace.index !== pt.curveNumber) return;
      t.querySelectorAll(".slice").forEach(function (s) {
        if (s.__data__ && s.__data__.i === pt.pointNumber) hit = s;
        else others.push(s);
      });
    });
    var path = hit && hit.querySelector("path.surface");
    if (!path) return;
    hit.parentNode.appendChild(hit); // draw the lifted slice above its neighbours
    var fill = path.style.fill || pt.color || "rgb(14, 17, 22)";
    path.style.setProperty("--sba-fill", fill);
    path.style.setProperty("--sba-shadow", fill.replace(/^rgb\((.*)\)$/, "rgba($1, 0.5)"));
    addClass(path, "sba-lift", undo);
    others.forEach(function (s) {
      var p = s.querySelector("path.surface");
      if (p) addClass(p, "sba-dim", undo);
    });
  }

  // Plotly redraws the pie after the centre-label relayout (and again when Dash re-renders the
  // graph), re-binding slice data by DOM position. Because the lifted slice is moved to the top,
  // a redraw would repaint it with its neighbour's shape. So the lift is (re)applied by slice
  // data after every redraw instead of being tied to one DOM node.
  function reliftPie(gd) {
    var h = gd._sbaHover;
    if (!h || !h.pie) return;
    h.undo.forEach(function (fn) { fn(); });
    h.undo = [];
    liftSlice(gd, h.pie, h.undo);
  }

  function hoverPie(gd, pt, key) {
    var h = { key: key, undo: [], center: null, pie: pt };
    gd._sbaHover = h;
    var redraw = null;
    var anns = (gd.layout && gd.layout.annotations) || [];
    for (var i = 0; i < anns.length; i++) {
      if (anns[i].name !== "center") continue;
      var total = 0;
      ((pt.fullData || pt.data).values || []).forEach(function (v) { total += Number(v) || 0; });
      var share = pt.percent != null ? pt.percent : (total ? pt.value / total : 0);
      var name = String(pt.label).split(" · ")[0].toLowerCase();
      h.center = i;
      h.centerText = anns[i].text;
      var muted = getComputedStyle(document.documentElement).getPropertyValue("--muted").trim() || "#646B78";
      redraw = setCenter(gd, i, "<b>" + (share * 100).toFixed(1) + "%</b><br><span style='font-size:12px;color:" + muted + "'>" +
        Number(pt.value).toLocaleString("en-US") + " " + name + "</span>");
      break;
    }
    Promise.resolve(redraw).then(function () {
      if (gd._sbaHover === h) reliftPie(gd); // skip if the mouse already moved on
    });
  }

  function hoverMap(gd, pt, key) {
    var hit = null;
    gd.querySelectorAll(".choroplethlayer .trace").forEach(function (t) {
      var cd = t.__data__;
      if (!cd || !cd[0] || !cd[0].trace || cd[0].trace.index !== pt.curveNumber) return;
      t.querySelectorAll("path.choroplethlocation").forEach(function (p) {
        if (p.__data__ && p.__data__.loc === pt.location) hit = p;
      });
    });
    if (!hit) return;
    var undo = [];
    hit.parentNode.appendChild(hit); // the grown state sits above its neighbours
    addClass(hit, "sba-lift", undo);
    gd._sbaHover = { key: key, undo: undo, center: null };
  }

  // ---- rich tooltip card -------------------------------------------------------
  var tip = null;
  function tipEl() {
    if (!tip) {
      tip = document.createElement("div");
      tip.className = "sba-tip";
      tip.setAttribute("role", "tooltip");
      document.body.appendChild(tip);
    }
    return tip;
  }
  function placeTip(x, y) {
    var t = tipEl();
    var gap = 18;
    var w = t.offsetWidth;
    var h = t.offsetHeight;
    var left = x + gap + w > window.innerWidth - 8 ? x - gap - w : x + gap;
    var top = y + gap + h > window.innerHeight - 8 ? y - gap - h : y + gap;
    t.style.left = Math.max(8, left) + "px";
    t.style.top = Math.max(8, top) + "px";
  }
  function renderTip(gd, html, auto, ev, anchor) {
    var t = tipEl();
    if (t._html !== html) {
      t.innerHTML = html; // built from our own data: server-side (names escaped) or by safeMarkup below
      t._html = html;
    }
    t.classList.toggle("sba-tip-auto", !!auto);
    t.classList.add("on");
    gd._sbaTip = true;
    if (ev && ev.event && ev.event.clientX != null) placeTip(ev.event.clientX, ev.event.clientY);
    else if (anchor) { // touch or programmatic hover: no pointer position, so sit beside Plotly's label
      var r = anchor.getBoundingClientRect();
      placeTip(r.left, r.top + r.height / 2);
    }
  }
  function showTip(gd, pt, ev) {
    var input = pt.data || {};
    var html = input.text && input.text[pt.pointNumber];
    if (!html) return hideTip(gd);
    renderTip(gd, html, false, ev, null);
  }
  function hideTip(gd) {
    if (tip) tip.classList.remove("on");
    gd._sbaTip = false;
  }

  // ---- every other chart: Plotly's own label, re-drawn as the same card ------------
  // Plotly still builds its hover label (style.css hides it); each label's <text> keeps the
  // hovertemplate output, markup included, in data-unformatted. That text is rebuilt here as the
  // card, so all charts share the map's tooltip without changing any hovertemplate.
  var TAG = /<(\/?)(b|i|em|br|sup|sub|span)\b[^<>]*>/gi;
  function esc(s) {
    return s.replace(/&(?!#?\w+;)/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  // Keep only the tags Plotly itself renders (no attributes: inline span styles are dropped) and
  // escape everything else, since data values such as lender names land inside this text.
  function safeMarkup(s) {
    var out = "";
    var last = 0;
    String(s || "").replace(TAG, function (m, close, tag, at) {
      out += esc(s.slice(last, at));
      last = at + m.length;
      tag = tag.toLowerCase();
      if (tag === "br") out += close ? "" : "<br>";
      else out += "<" + close + (tag === "span" ? "span" : tag) + ">";
      return m;
    });
    return out + esc(s.slice(last));
  }
  function plain(html) { return html.replace(/<[^>]*>/g, ""); }
  function lines(raw) {
    return safeMarkup(raw).split(/<br>/).map(function (l) { return l.trim(); })
      .filter(function (l) { return plain(l).trim(); });
  }
  function colorOf(el) {
    if (!el) return null;
    var c = el.style.fill && el.style.fill !== "none" ? el.style.fill : el.style.stroke;
    if (!c || c === "none" || /rgba\([^)]*,\s*0\)$/.test(c) || /^(rgb\(255, 255, 255\)|#fff(fff)?)$/i.test(c)) return null;
    return c;
  }
  function dot(color) {
    return color ? '<span class="sba-tip-dot" style="background:' + esc(color) + '"></span>' : "";
  }
  // One label/value row of the card: "Label: value" or "Label <b>value</b>" split in two,
  // anything else across the full width.
  function row(line, color) {
    var m = line.match(/^(.*?):\s+(.+)$/) || line.match(/^(.*\S)\s+(<b>[^<]*<\/b>)$/);
    if (m && plain(m[1]).trim()) {
      return '<span class="sba-tip-key">' + dot(color) + "<span>" + m[1] + '</span></span><span class="sba-tip-val">' +
        m[2] + "</span>";
    }
    return '<span class="sba-tip-wide">' + dot(color) + "<span>" + line + "</span></span>";
  }
  function card(title, tag, titleColor, items) {
    var head = title ? '<div class="sba-tip-head"><span class="sba-tip-title">' + dot(titleColor) + "<span>" + title + "</span></span>" +
      (tag ? '<span class="sba-tip-tag">' + tag + "</span>" : "") + "</div>" : "";
    var rows = items.map(function (it) {
      return it.lines.map(function (l, k) { return row(l, k === 0 ? it.color : null); }).join("");
    }).join("");
    return head + (rows ? '<div class="sba-tip-rows' + (title ? "" : " sba-tip-rows-only") + '">' + rows + "</div>" : "");
  }
  function attr(el, name) { return el ? el.getAttribute(name) || "" : ""; }
  function labelCard(gd) {
    var layer = gd.querySelector(".hoverlayer");
    if (!layer) return null;
    var legend = layer.querySelector(".legend"); // unified hover ("x unified"): one box, a row per trace
    if (legend) {
      var items = [];
      legend.querySelectorAll(".traces").forEach(function (tr) {
        var ls = lines(attr(tr.querySelector(".legendtext"), "data-unformatted"));
        var sw = tr.querySelector(".legendlines path") || tr.querySelector(".legendpoints path") ||
          tr.querySelector(".legendfill path") || tr.querySelector(".layers path");
        if (ls.length) items.push({ lines: ls, color: colorOf(sw) });
      });
      var title = lines(attr(legend.querySelector(".legendtitletext"), "data-unformatted")).join(" ");
      return items.length ? { html: card(title, "", null, items), anchor: legend } : null;
    }
    var boxes = layer.querySelectorAll(".hovertext"); // closest hover: one box per hovered point
    if (!boxes.length) return null;
    if (boxes.length === 1) {
      var b = boxes[0];
      var ls1 = lines(attr(b.querySelector("text.nums"), "data-unformatted"));
      var name = plain(lines(attr(b.querySelector("text.name"), "data-unformatted")).join(" "));
      var color = colorOf(b.querySelector("path"));
      if (!ls1.length) return null;
      // a lone "Label: value" line reads best as a row; otherwise the first line is the title
      if (ls1.length === 1 && /:\s/.test(plain(ls1[0]))) {
        return { html: card(name ? esc(name) : "", "", null, [{ lines: ls1, color: color }]), anchor: b };
      }
      return { html: card(ls1[0], name ? esc(name) : "", color, [{ lines: ls1.slice(1), color: null }]), anchor: b };
    }
    var axis = layer.querySelector(".axistext text");
    var many = [];
    boxes.forEach(function (bx) {
      var l = lines(attr(bx.querySelector("text.nums"), "data-unformatted"));
      if (l.length) many.push({ lines: l, color: colorOf(bx.querySelector("path")) });
    });
    return many.length ? { html: card(axis ? safeMarkup(attr(axis, "data-unformatted")) : "", "", null, many), anchor: boxes[0] } : null;
  }
  function showLabelTip(gd, ev) {
    var built = labelCard(gd);
    if (built) renderTip(gd, built.html, true, ev, built.anchor);
    else hideTip(gd);
  }

  function onHover(gd, ev) {
    var pt = ev && ev.points && ev.points[0];
    if (!pt) return;
    var meta = (pt.data && pt.data.meta) || (pt.fullData && pt.fullData.meta);
    if (meta === "sba-tooltip") showTip(gd, pt, ev);
    else showLabelTip(gd, ev);
    var type = (pt.fullData || pt.data || {}).type;
    if (type !== "pie" && type !== "choropleth") return;
    var key = type + ":" + pt.curveNumber + ":" + (type === "pie" ? pt.pointNumber : pt.location);
    if (gd._sbaHover && gd._sbaHover.key === key) return;
    clear(gd);
    if (type === "pie") hoverPie(gd, pt, key);
    else hoverMap(gd, pt, key);
  }

  function bind(gd) {
    if (typeof gd.on !== "function" || !gd._ev || gd._sbaEv === gd._ev) return;
    gd._sbaEv = gd._ev; // re-bind if Plotly ever rebuilds the graph's event emitter
    gd.on("plotly_hover", function (ev) { onHover(gd, ev); });
    gd.on("plotly_unhover", function () { clear(gd); hideTip(gd); });
    gd.on("plotly_afterplot", function () { reliftPie(gd); });
    if (gd._sbaDom) return; // DOM listeners survive an event-emitter rebuild; add them once
    gd._sbaDom = true;
    // Plotly only re-emits hover when the hovered point changes, so the card follows the cursor here
    gd.addEventListener("mousemove", function (e) { if (gd._sbaTip) placeTip(e.clientX, e.clientY); });
    gd.addEventListener("mouseleave", function () { hideTip(gd); });
  }

  var queued = false;
  function scan() {
    queued = false;
    document.querySelectorAll(".js-plotly-plot").forEach(bind);
  }
  function queue() {
    if (queued) return;
    queued = true;
    window.setTimeout(scan, 60); // not requestAnimationFrame: it pauses in background tabs
  }
  function start() {
    queue();
    new MutationObserver(queue).observe(document.body, { childList: true, subtree: true });
  }
  // the card is position: fixed, so it would float away from the chart when the page scrolls
  window.addEventListener("scroll", function () { if (tip) tip.classList.remove("on"); }, { passive: true });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
