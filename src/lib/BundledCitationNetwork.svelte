<script>
    import { onMount, onDestroy } from "svelte";
    import * as d3 from "d3";
    import { hierarchy as d3Hierarchy } from "d3-hierarchy";
    import { ApiService } from "./api.js";

    // Exposed tunables for bundling/cluster behavior
    export let bundleBeta = 0.85; // curveBundle beta
    export let clusterInnerPadding = 100; // like radius-100 in the reference
    export let yearWeightAlpha = 1.35; // superlinear angle weighting
    export let desiredNodeRadius = 2.2; // node visual radius in px
    export let desiredMinGap = 3; // min gap along arc between nodes
    export let zoomMin = 0.02; // min zoom scale
    export let zoomMax = 12; // max zoom scale

    let container;
    let canvas;
    let ctx;
    let svgLegend;
    let width = 900;
    let height = 640;
    let networkData = null;
    let loading = true;
    let error = null;

    // Color scale
    let yMin = 0;
    let yMax = 1;
    let yearColor = null;

    // Filter
    let availableYears = [];
    let selectedYears = new Set();

    // Zoom/pan
    let currentTransform = d3.zoomIdentity;

    // Hierarchy and layout
    let root = null;
    let radius = 400;

    // Cached draw data
    let edgePaths = [];
    let leafPositions = [];
    let yearLabels = [];
    let leafRingRadius = 0;
    let nodeDetailsCache = new Map();
    let currentHoveredElement = null;

    onMount(async () => {
        try {
            loading = true;
            const params = {
                year_from: 2020,
                year_to: null,
                max_edges: 50000,
                min_degree: 0,
                include_isolated: false,
            };
            networkData = await ApiService.getCitationNetwork(params);
            initScales();
            buildHierarchy();
            render();
        } catch (e) {
            error = e?.message || String(e);
        } finally {
            loading = false;
        }
        window.addEventListener("resize", handleResize);
    });

    onDestroy(() => {
        window.removeEventListener("resize", handleResize);
    });

    function handleResize() {
        if (!container) return;
        const rect = container.getBoundingClientRect();
        width = Math.max(600, Math.floor(rect.width));
        height = Math.max(520, Math.floor(rect.height));
        render();
    }

    function initScales() {
        if (!networkData) return;
        const years = networkData.nodes
            .map((d) => d.year)
            .filter((v) => v != null && !isNaN(v));
        yMin = years.length ? d3.min(years) : 0;
        yMax = years.length ? d3.max(years) : 1;
        // Soft cubehelix palette for visual coherence
        const start = d3.hsl(210, 0.25, 0.88);
        const end = d3.hsl(310, 0.25, 0.45);
        const cubehelixInterp = d3.interpolateCubehelixLong(start, end);
        yearColor = d3.scaleSequential(cubehelixInterp).domain([yMin, yMax]);
        availableYears = Array.from(new Set(years)).sort(d3.ascending);
        selectedYears = new Set(availableYears);
    }

    function toggleYear(year) {
        const newSet = new Set(selectedYears);
        if (newSet.has(year)) {
            newSet.delete(year);
        } else {
            newSet.add(year);
        }
        if (newSet.size === 0) return;
        selectedYears = newSet;
        buildHierarchy();
        render();
    }

    function selectAllYears() {
        selectedYears = new Set(availableYears);
        buildHierarchy();
        render();
    }

    function deselectAllYears() {
        if (availableYears.length === 0) return;
        selectedYears = new Set([availableYears[0]]);
        buildHierarchy();
        render();
    }

    function buildHierarchy() {
        if (!networkData) return;
        const yearGroups = new Map();
        networkData.nodes.forEach((node) => {
            const y = node.year;
            if (y == null || !selectedYears.has(y)) return;
            if (!yearGroups.has(y)) yearGroups.set(y, []);
            yearGroups.get(y).push({ name: node.id, data: node });
        });
        const yearNodes = Array.from(yearGroups.entries())
            .sort((a, b) => a[0] - b[0])
            .map(([year, papers]) => ({
                name: String(year),
                children: papers.sort((a, b) => d3.ascending(a.name, b.name)),
            }));
        root = d3Hierarchy({ name: "root", children: yearNodes });
    }

    function render() {
        if (!networkData || !root || !container) return;
        d3.select(container).selectAll("canvas").remove();
        d3.select(container).selectAll("svg").remove();

        requestAnimationFrame(() => {
            if (!container) return;
            const rect = container.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) {
                setTimeout(render, 50);
                return;
            }
            width = Math.max(600, Math.floor(rect.width || width));
            height = Math.max(520, Math.floor(rect.height || height));
            continueRender();
        });
    }

    function continueRender() {
        if (!networkData || !root || !container) return;

        // Create Canvas
        const dpr = window.devicePixelRatio || 1;
        canvas = d3
            .select(container)
            .append("canvas")
            .attr("width", width * dpr)
            .attr("height", height * dpr)
            .style("width", width + "px")
            .style("height", height + "px")
            .style("position", "absolute")
            .style("top", 0)
            .style("left", 0)
            .node();
        ctx = canvas.getContext("2d");
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        // SVG overlay for legend
        svgLegend = d3
            .select(container)
            .append("svg")
            .attr("width", width)
            .attr("height", height)
            .style("position", "absolute")
            .style("top", 0)
            .style("left", 0)
            .style("pointer-events", "none");

        // Apply cluster layout
        const clusterLayout = d3.cluster();

        // First, compute angle distribution using superlinear weights (not container limited)
        const childrenYears = (root.children || []).slice().sort((a, b) => {
            const ay = Number(a.data.name);
            const by = Number(b.data.name);
            return ay - by;
        });
        const leavesByYear = new Map();
        childrenYears.forEach((yn) => {
            leavesByYear.set(yn, yn.leaves().slice());
        });
        const totalLeaves =
            d3.sum(
                childrenYears,
                (yn) => (leavesByYear.get(yn) || []).length,
            ) || 1;
        const alpha = yearWeightAlpha;
        const weights = new Map();
        childrenYears.forEach((yn) => {
            const c = (leavesByYear.get(yn) || []).length;
            weights.set(yn, Math.pow(Math.max(1, c), alpha));
        });
        const totalWeight =
            d3.sum(childrenYears, (yn) => weights.get(yn) || 0) || 1;

        // Compute angle spans for each year
        const yearSpans = new Map();
        let angleCursor = 0;
        childrenYears.forEach((yn) => {
            const w = weights.get(yn) || 0;
            const span = (w / totalWeight) * 2 * Math.PI;
            yearSpans.set(yn, { start: angleCursor, end: angleCursor + span });
            angleCursor += span;
        });

        // Compute required radius based on node density (NOT container limited)
        const perNodeArcNeeded = desiredNodeRadius * 2 + desiredMinGap; // pixels needed per node along arc
        let requiredRadius = 100; // minimum
        childrenYears.forEach((yn) => {
            const groupLeaves = leavesByYear.get(yn) || [];
            if (!groupLeaves.length) return;
            const span = yearSpans.get(yn);
            const angle = span.end - span.start;
            if (angle <= 1e-6) return;
            const rNeeded = (perNodeArcNeeded * groupLeaves.length) / angle;
            if (rNeeded > requiredRadius) requiredRadius = rNeeded;
        });

        // Use clusterInnerPadding to mimic radius-100 in reference
        radius = Math.max(100, requiredRadius + clusterInnerPadding);
        const radialLeafR = Math.max(60, radius - clusterInnerPadding);
        leafRingRadius = radialLeafR;

        // Now apply cluster layout with computed radius
        clusterLayout.size([2 * Math.PI, radialLeafR]);
        clusterLayout(root);

        // Assign positions based on computed angles, on the leaf ring at radialLeafR
        childrenYears.forEach((yn) => {
            const groupLeaves = leavesByYear.get(yn) || [];
            if (!groupLeaves.length) return;
            const span = yearSpans.get(yn);
            const start = span.start;
            const end = span.end;
            groupLeaves.sort((a, b) => d3.ascending(a.data.name, b.data.name));
            for (let j = 0; j < groupLeaves.length; j++) {
                const t = (j + 0.5) / Math.max(1, groupLeaves.length);
                const angle = start + t * Math.max(1e-6, end - start);
                const leaf = groupLeaves[j];
                leaf.x = angle;
                leaf.y = radialLeafR;
                leaf.data.__visR = desiredNodeRadius;
            }
        });
        // Propagate angles to internal nodes as mean of children
        root.eachAfter((node) => {
            if (node.children && node.children.length) {
                node.x = d3.mean(node.children, (c) => c.x);
            }
        });

        // Precompute year label positions at mid-angle of each sector
        yearLabels = [];
        childrenYears.forEach((yn) => {
            const span = yearSpans.get(yn);
            if (!span) return;
            const mid = (span.start + span.end) / 2;
            yearLabels.push({ angle: mid, year: yn.data.name });
        });

        // Build leaf map and positions
        const leafMap = new Map();
        const idToYear = new Map();
        networkData.nodes.forEach((n) => idToYear.set(n.id, n.year));
        leafPositions = [];
        root.leaves().forEach((leaf) => {
            leafMap.set(leaf.data.name, leaf);
            const x = Math.cos(leaf.x) * leaf.y;
            const y = Math.sin(leaf.x) * leaf.y;
            const r = Number.isFinite(leaf.data.__visR)
                ? leaf.data.__visR
                : desiredNodeRadius;
            const yr = idToYear.get(leaf.data.name);
            leafPositions.push({ id: leaf.data.name, x, y, r, year: yr });
        });

        // Radial bundle path generator (we will produce Cartesian paths to snap endpoints exactly)
        const cartesianBundle = d3
            .line()
            .curve(d3.curveBundle.beta(bundleBeta))
            .x((p) => p.x)
            .y((p) => p.y);

        function polarToXY(node) {
            return {
                x: Math.cos(node.x) * node.y,
                y: Math.sin(node.x) * node.y,
            };
        }

        // Build quick lookup for exact leaf centers
        const leafCenterById = new Map();
        leafPositions.forEach((p) =>
            leafCenterById.set(p.id, { x: p.x, y: p.y }),
        );

        function findPath(source, target) {
            const sLeaf = leafMap.get(source);
            const tLeaf = leafMap.get(target);
            if (!sLeaf || !tLeaf) return null;
            const sPath = sLeaf.path(root);
            const tPath = tLeaf.path(root);
            const commonAncestor = sPath.find((n) => tPath.includes(n)) || root;
            const combined = [
                ...sLeaf.path(commonAncestor),
                ...tLeaf.path(commonAncestor).reverse(),
            ];
            return combined.length > 0 ? combined : [sLeaf, tLeaf];
        }

        // Precompute Path2D for edges
        const visibleNodeIds = new Set(leafPositions.map((p) => p.id));
        edgePaths = [];
        networkData.links.forEach((l) => {
            if (l.source === l.target) return;
            const s = typeof l.source === "object" ? l.source.id : l.source;
            const t = typeof l.target === "object" ? l.target.id : l.target;
            if (!visibleNodeIds.has(s) || !visibleNodeIds.has(t)) return;
            const pathNodes = findPath(s, t);
            if (!pathNodes) return;
            const pts = pathNodes.map((n) => polarToXY(n));
            const sC = leafCenterById.get(s);
            const tC = leafCenterById.get(t);
            if (pts.length >= 1 && sC) pts[0] = sC;
            if (pts.length >= 2 && tC) pts[pts.length - 1] = tC;
            const pathStr = cartesianBundle(pts);
            if (!pathStr) return;
            const p2d = new Path2D(pathStr);
            const tYear = idToYear.get(t);
            edgePaths.push({ p2d, tYear });
        });

        // Zoom/pan on canvas (initial scale fit like reference viewBox)
        const networkDiameter = radius * 2;
        const containerSize = Math.min(width, height);
        const initialScale = Math.min(
            1,
            (containerSize / networkDiameter) * 0.9,
        );

        // Set initial transform (centered and scaled)
        currentTransform = d3.zoomIdentity
            .translate(width / 2, height / 2)
            .scale(initialScale);

        const zoom = d3
            .zoom()
            .scaleExtent([zoomMin, zoomMax])
            .on("start", () => {
                if (canvas) {
                    canvas.style.cursor = "grabbing";
                }
            })
            .on("zoom", (event) => {
                currentTransform = event.transform || d3.zoomIdentity;
                draw();
            })
            .on("end", () => {
                if (canvas) {
                    canvas.style.cursor = "grab";
                }
            });
        d3.select(canvas).call(zoom).call(zoom.transform, currentTransform);

        // Setup mouse events for tooltips
        d3.select(canvas)
            .on("mousemove", handleMouseMove)
            .on("mouseout", () => {
                currentHoveredElement = null;
                hideTooltip();
            });

        draw();
        createLegend();
        createScalabilityNote();
    }

    function createScalabilityNote() {
        if (!svgLegend) return;
        
        // Remove existing note if any
        svgLegend.select(".scalability-note").remove();
        
        const note = svgLegend
            .append("g")
            .attr("class", "scalability-note")
            .attr("transform", `translate(12,${height - 60})`);
        
        note
            .append("rect")
            .attr("width", 480)
            .attr("height", 66)
            .attr("rx", 4)
            .attr("ry", 4)
            .attr("fill", "rgba(255,255,255,0.92)")
            .attr("stroke", "#d0d0d0")
            .attr("stroke-width", 1);
        
        note
            .append("text")
            .attr("x", 10)
            .attr("y", 16)
            .attr("fill", "#333")
            .attr("font-size", "11px")
            .attr("font-weight", "600")
            .text("Scalability:");
        
        note
            .append("text")
            .attr("x", 10)
            .attr("y", 32)
            .attr("fill", "#555")
            .attr("font-size", "10px")
            .text("Rendered on Canvas to avoid DOM overhead.");
        note
            .append("text")
            .attr("x", 10)
            .attr("y", 46)
            .attr("fill", "#555")
            .attr("font-size", "10px")
            .text("Line width scales with zoom to preserve legibility.");
    }

    // Convert screen coordinates to data coordinates
    function screenToData(x, y) {
        const tx = (x - currentTransform.x) / currentTransform.k;
        const ty = (y - currentTransform.y) / currentTransform.k;
        return { x: tx, y: ty };
    }

    function handleMouseMove(event) {
        if (!canvas || !ctx) return;
        const rect = canvas.getBoundingClientRect();
        const screenX = event.clientX - rect.left;
        const screenY = event.clientY - rect.top;
        const dataCoords = screenToData(screenX, screenY);

        // Check nodes only
        let hoveredNode = null;
        for (const p of leafPositions) {
            const dx = dataCoords.x - p.x;
            const dy = dataCoords.y - p.y;
            const dist = Math.hypot(dx, dy);
            if (dist <= p.r + 2) {
                hoveredNode = p;
                break;
            }
        }

        if (hoveredNode) {
            const nodeKey = `node-${hoveredNode.id}`;
            if (currentHoveredElement !== nodeKey) {
                currentHoveredElement = nodeKey;
                showNodeTooltip(event, hoveredNode);
            }
        } else {
            if (currentHoveredElement !== null) {
                currentHoveredElement = null;
                hideTooltip();
            }
        }
    }

    async function showNodeTooltip(event, node) {
        const nodeKey = `node-${node.id}`;

        if (nodeDetailsCache.has(node.id)) {
            const details = nodeDetailsCache.get(node.id);
            if (details && currentHoveredElement === nodeKey) {
                showRichTooltip(event, details);
            }
            return;
        }

        showLoadingTooltip(event);

        try {
            const details = await ApiService.getPaperDetails(node.id);
            nodeDetailsCache.set(node.id, details);
            if (currentHoveredElement === nodeKey && details) {
                showRichTooltip(event, details);
            }
        } catch (e) {
            nodeDetailsCache.set(node.id, null);
        }
    }

    function showLoadingTooltip(event) {
        const tooltip = d3
            .select("body")
            .selectAll(".network-tooltip")
            .data([{ loading: true }]);
        const tooltipEnter = tooltip
            .enter()
            .append("div")
            .attr("class", "network-tooltip")
            .style("position", "absolute")
            .style("background", "rgba(0, 0, 0, 0.9)")
            .style("color", "white")
            .style("padding", "12px 14px")
            .style("border-radius", "8px")
            .style("font-size", "11px")
            .style("pointer-events", "none")
            .style("z-index", "1000")
            .style("box-shadow", "0 4px 12px rgba(0,0,0,0.4)")
            .style("max-width", "200px")
            .style("line-height", "1.4");
        tooltipEnter.merge(tooltip).html(`
          <div style="text-align: center;">
            <div style="margin-bottom: 8px;">⏳</div>
            <div>Loading paper details...</div>
          </div>
        `);
        setTooltipPosition(tooltipEnter.merge(tooltip), event);
    }

    function showRichTooltip(event, info) {
        const tooltip = d3
            .select("body")
            .selectAll(".network-tooltip")
            .data([info]);
        const tooltipEnter = tooltip
            .enter()
            .append("div")
            .attr("class", "network-tooltip")
            .style("position", "absolute")
            .style("background", "rgba(0, 0, 0, 0.9)")
            .style("color", "white")
            .style("padding", "12px 14px")
            .style("border-radius", "8px")
            .style("font-size", "11px")
            .style("pointer-events", "none")
            .style("z-index", "1000")
            .style("box-shadow", "0 4px 12px rgba(0,0,0,0.4)")
            .style("max-width", "400px")
            .style("line-height", "1.4");

        const localFields = [
            "paperid",
            "doi",
            "year",
            "date",
            "doctype",
            "cited_by_count",
            "reference_count",
            "patent_count",
            "indegree",
            "outdegree",
            "degree",
            "network_cited_by_count",
        ];
        const openalexFields = ["title", "venue", "authors", "abstract"];

        let htmlContent = "";
        openalexFields.forEach((key) => {
            if (info[key]) {
                const value = info[key];
                if (key === "title") {
                    htmlContent += `<div style="margin-bottom: 8px; font-weight: 600; font-size: 12px;">${value}</div>`;
                } else if (key === "venue") {
                    htmlContent += `<div style="margin-bottom: 6px; color: #ddd;">${value}</div>`;
                } else if (key === "authors") {
                    htmlContent += `<div style="margin-bottom: 6px; color: #ccc;">${value}</div>`;
                } else if (key === "abstract") {
                    htmlContent += `<div style="margin-bottom: 8px; font-size: 10px; max-height: 100px; overflow-y: auto;">${value}</div>`;
                }
            }
        });

        localFields.forEach((key) => {
            if (info[key] !== undefined && info[key] !== null) {
                const value = info[key];
                const displayValue =
                    value !== null && value !== undefined ? value : "-";
                htmlContent += `<div style="margin-bottom: 3px;"><strong>${key}:</strong> ${displayValue}</div>`;
            }
        });

        tooltipEnter.merge(tooltip).html(htmlContent);
        setTooltipPosition(tooltipEnter.merge(tooltip), event);
    }

    function setTooltipPosition(tooltipSel, event) {
        const margin = 8;
        const desiredX = event.pageX + 15;
        const desiredY = event.pageY - 10;
        const node = tooltipSel.node();
        if (!node) return;
        const rect = node.getBoundingClientRect();
        const maxX = window.scrollX + window.innerWidth - rect.width - margin;
        const maxY = window.scrollY + window.innerHeight - rect.height - margin;
        const minX = window.scrollX + margin;
        const minY = window.scrollY + margin;
        const clampedX = Math.max(minX, Math.min(maxX, desiredX));
        const clampedY = Math.max(minY, Math.min(maxY, desiredY));
        tooltipSel.style("left", clampedX + "px").style("top", clampedY + "px");
    }

    function hideTooltip() {
        d3.selectAll(".network-tooltip").remove();
    }

    function draw() {
        if (!ctx) return;
        const dpr = window.devicePixelRatio || 1;
        // Clear
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.restore();

        ctx.save();
        ctx.setTransform(
            currentTransform.k * dpr,
            0,
            0,
            currentTransform.k * dpr,
            currentTransform.x * dpr,
            currentTransform.y * dpr,
        );

        const k = Math.max(1e-6, currentTransform.k || 1);
        // Keep edge width roughly constant in screen space
        let desiredScreenLine = 0.8; // px
        if (k < 0.5) desiredScreenLine = 1.1; // ensure visibility when zoomed far out
        const worldLineWidth = desiredScreenLine / k;
        // Keep node radius readable at small zoom
        const minScreenNodeR = 1.2; // px
        // Adjust blending at extreme zoom-out to avoid grey mush
        const useMultiply = k >= 0.25;

        // Draw edges with underpaint pass for anti-aliasing
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        // Sort by target year for coherent layering
        const orderedEdges = edgePaths
            .slice()
            .sort((a, b) => (a.tYear ?? 0) - (b.tYear ?? 0));
        orderedEdges.forEach(({ p2d, tYear }) => {
            const c = d3.color(yearColor(tYear)) || { r: 160, g: 160, b: 160 };
            const underAlpha = 0.18;
            ctx.globalCompositeOperation = "source-over";
            ctx.strokeStyle = `rgba(${c.r},${c.g},${c.b},${underAlpha})`;
            ctx.lineWidth = worldLineWidth + Math.max(0.3 / k, 0.15 / k);
            ctx.stroke(p2d);
        });

        // Main edge pass
        const prevComp = ctx.globalCompositeOperation;
        ctx.globalCompositeOperation = useMultiply ? "multiply" : "source-over";
        orderedEdges.forEach(({ p2d, tYear }) => {
            const c = d3.color(yearColor(tYear)) || { r: 160, g: 160, b: 160 };
            const alphaBoost = k < 0.5 ? Math.min(0.2, 0.5 - k) : 0;
            const alpha = Math.min(0.9, 0.7 + alphaBoost);
            ctx.strokeStyle = `rgba(${c.r},${c.g},${c.b},${alpha})`;
            ctx.lineWidth = worldLineWidth;
            ctx.stroke(p2d);
        });
        ctx.globalCompositeOperation = prevComp;

        // Draw nodes
        leafPositions.forEach((p) => {
            const worldR = Math.max(p.r, minScreenNodeR / k);
            ctx.beginPath();
            ctx.arc(p.x, p.y, worldR, 0, Math.PI * 2);
            const nc = yearColor(p.year) || "#a6a6a6";
            ctx.fillStyle = nc;
            ctx.fill();
            ctx.lineWidth = Math.max(0.5 / k, 0.4 / k);
            ctx.strokeStyle = "#fff";
            ctx.stroke();
        });

        // Year labels outside leaf ring
        if (yearLabels.length) {
            ctx.fillStyle = "#667084";
            ctx.font = "110px system-ui, -apple-system, Segoe UI, Roboto";
            yearLabels.forEach(({ angle, year }) => {
                const r = leafRingRadius + 16;
                const tx = Math.cos(angle) * r;
                const ty = Math.sin(angle) * r;
                ctx.save();
                ctx.translate(tx, ty);
                const rotateDeg = (angle * 180) / Math.PI - 90;
                ctx.rotate((rotateDeg * Math.PI) / 180);
                const isLeft = angle >= Math.PI;
                ctx.textAlign = isLeft ? "right" : "left";
                ctx.textBaseline = "middle";
                ctx.fillText(String(year), isLeft ? -6 : 6, 0);
                ctx.restore();
            });
        }

        ctx.restore();
    }

    function createLegend() {
        if (!svgLegend) return;
        const legend = svgLegend
            .append("g")
            .attr("class", "legend")
            .attr("transform", "translate(12,12)");
        const legendWidth = 260;
        const titleY = 14;
        const row1Y = 32;
        const row2Top = 64;

        legend
            .append("rect")
            .attr("width", legendWidth)
            .attr("height", row2Top + 34)
            .attr("rx", 6)
            .attr("ry", 6)
            .attr("fill", "rgba(255,255,255,0.9)")
            .attr("stroke", "#e0e0e0");
        legend
            .append("text")
            .attr("x", 10)
            .attr("y", titleY)
            .attr("fill", "#333")
            .attr("font-size", 12)
            .attr("font-weight", 600)
            .text("Legend");

        // Node example
        legend
            .append("circle")
            .attr("cx", 22)
            .attr("cy", row1Y)
            .attr("r", 2.5)
            .attr("fill", "#a6a6a6")
            .attr("stroke", "#fff");
        legend
            .append("text")
            .attr("x", 32)
            .attr("y", row1Y + 4)
            .attr("fill", "#555")
            .attr("font-size", 11)
            .text("Paper node");

        // Link color
        if (yMin < yMax) {
            // Gradient bar for year (continuous)
            const defs = svgLegend.append("defs");
            const grad = defs
                .append("linearGradient")
                .attr("id", "year-gradient-continuous")
                .attr("x1", "0%")
                .attr("x2", "100%");
            grad.append("stop")
                .attr("offset", "0%")
                .attr("stop-color", yearColor(yMin));
            grad.append("stop")
                .attr("offset", "100%")
                .attr("stop-color", yearColor(yMax));

            const gradX = 10;
            const gradW = legendWidth - gradX - 14;
            legend
                .append("text")
                .attr("x", 10)
                .attr("y", row2Top - 8)
                .attr("fill", "#555")
                .attr("font-size", 11)
                .text("Color = year");
            legend
                .append("rect")
                .attr("x", gradX)
                .attr("y", row2Top)
                .attr("width", gradW)
                .attr("height", 10)
                .attr("fill", "url(#year-gradient-continuous)")
                .attr("stroke", "#ddd");
            legend
                .append("text")
                .attr("x", gradX)
                .attr("y", row2Top + 20)
                .attr("fill", "#777")
                .attr("font-size", 10)
                .text(String(yMin));
            legend
                .append("text")
                .attr("x", gradX + gradW)
                .attr("y", row2Top + 20)
                .attr("text-anchor", "end")
                .attr("fill", "#777")
                .attr("font-size", 10)
                .text(String(yMax));
        }
    }
</script>

<div class="bundled-citation-network" bind:this={container}>
    {#if loading}
        <div class="status">Loading bundled citation network…</div>
    {:else if error}
        <div class="status error">{error}</div>
    {:else if !loading && !error}
        <div class="filter-panel">
            <div class="filter-header">
                <span>Filter by Year</span>
                <div class="filter-actions">
                    <button
                        type="button"
                        on:click={selectAllYears}
                        class="btn-small">All</button
                    >
                    <button
                        type="button"
                        on:click={deselectAllYears}
                        class="btn-small">None</button
                    >
                </div>
            </div>
            <div class="year-checkboxes">
                {#each availableYears as year}
                    <label class="checkbox-label">
                        <input
                            type="checkbox"
                            checked={selectedYears.has(year)}
                            on:change={() => toggleYear(year)}
                        />
                        <span>{year}</span>
                    </label>
                {/each}
            </div>
        </div>
    {/if}
</div>

<style>
    .bundled-citation-network {
        display: block;
        overflow: hidden;
    }
    :global(.bundled-citation-network canvas) {
        cursor: grab;
    }
    :global(.bundled-citation-network canvas:active) {
        cursor: grabbing;
    }
</style>
