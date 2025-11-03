<script>
    import { onMount, onDestroy } from "svelte";
    import * as d3 from "d3";
    import { ApiService } from "./api.js";

    export let width = 928;
    export let height = 600;
    export let year_from = 2020;
    export let year_to = null;
    export let max_edges = 5000;
    export let min_degree = 0;
    export let include_isolated = false;
    export let charge_strength = -30;
    export let alpha_decay = 0.0228;
    export let velocity_decay = 0.4;
    export let link_distance = null;

    let container;
    let simulation;
    let canvas;
    let ctx;
    let svg;
    let resizeObserver;
    let containerWidth = 0;
    let containerHeight = 0;

    let loading = true;
    let error = null;
    let networkData = null;
    let links = [];
    let nodes = [];

    let currentTransform = d3.zoomIdentity;
    let hoveredNode = null;
    let hoveredLink = null;
    let draggedNode = null;
    const paperCache = new Map();
    let tooltipTimeout = null;

    let sizeScale = null;
    let colorScale = null;
    let getIndegree = null;
    let yMin = 0;
    let yMax = 0;

    let filterYearFrom = null;
    let filterYearTo = null;
    let filterCitedMin = 0;
    let filterCitedMax = 0;
    let dynamicCitedMin = 0;
    let dynamicCitedMax = 0;

    onMount(async () => {
        loading = true;
        error = null;
        try {
            networkData = await ApiService.getCitationNetwork({
                year_from,
                year_to,
                max_edges,
                min_degree,
                include_isolated,
            });
            setupResizeObserver();
            createChart(networkData);
        } catch (e) {
            error = e?.message || "Failed to load network.";
        } finally {
            loading = false;
        }
    });

    onDestroy(() => {
        if (simulation) {
            try {
                simulation.stop();
            } catch (_) {}
        }
        if (resizeObserver) {
            try {
                resizeObserver.disconnect();
            } catch (_) {}
        }
    });

    function createChart(data) {
        if (!container || !data) return;

        d3.select(container).selectAll("*").remove();

        links = data.links.map((d) => ({ ...d }));
        nodes = data.nodes.map((d) => ({ ...d }));

        getIndegree = (n) => n?.network_cited_by_count ?? n?.indegree ?? 0;
        const maxIndegree = d3.max(nodes, getIndegree) || 0;
        sizeScale = d3
            .scaleSqrt()
            .domain([0, Math.max(1, maxIndegree)])
            .range([3, 12]);

        const years = nodes
            .map((n) => n?.year)
            .filter((v) => v !== null && v !== undefined);
        yMin = years.length ? d3.min(years) : 0;
        yMax = years.length ? d3.max(years) : 1;
        colorScale = d3
            .scaleSequential(d3.interpolateBuGn)
            .domain([yMin, yMax]);

        filterYearFrom = yMin;
        filterYearTo = yMax;
        filterCitedMin = 0;
        filterCitedMax = maxIndegree;
        dynamicCitedMin = 0;
        dynamicCitedMax = maxIndegree;
        updateFilterBounds();

        const rect = container.getBoundingClientRect();
        containerWidth = Math.max(0, Math.floor(rect.width)) || width;
        containerHeight = Math.max(0, Math.floor(rect.height)) || height;

        // Auto-tune force parameters based on graph size
        let tunedCharge = charge_strength;
        let tunedAlphaDecay = alpha_decay;
        let tunedVelocityDecay = velocity_decay;
        if (charge_strength === -30 && nodes.length > 1500) {
            tunedCharge = -20;
            tunedAlphaDecay = 0.03;
            tunedVelocityDecay = 0.45;
        } else if (charge_strength === -30 && nodes.length < 400) {
            tunedCharge = -40;
            tunedAlphaDecay = 0.02;
            tunedVelocityDecay = 0.38;
        }

        const linkForce = d3.forceLink(links).id((d) => d.id);
        if (link_distance != null && isFinite(+link_distance)) {
            linkForce.distance(+link_distance);
        }

        simulation = d3
            .forceSimulation(nodes)
            .force("link", linkForce)
            .force("charge", d3.forceManyBody().strength(tunedCharge))
            .force(
                "collide",
                d3
                    .forceCollide()
                    .radius((d) => Math.max(2, sizeScale(getIndegree(d)) + 2))
                    .strength(0.7)
                    .iterations(2),
            )
            .force(
                "center",
                d3.forceCenter(containerWidth / 2, containerHeight / 2),
            )
            .velocityDecay(tunedVelocityDecay)
            .alpha(1)
            .alphaDecay(tunedAlphaDecay)
            .on("tick", ticked);

        // Canvas for network
        canvas = d3
            .select(container)
            .append("canvas")
            .attr("width", containerWidth)
            .attr("height", containerHeight)
            .style("width", "100%")
            .style("height", "100%")
            .style("display", "block")
            .style("background", "white")
            .node();
        ctx = canvas.getContext("2d");

        const dpr = window.devicePixelRatio || 1;
        canvas.width = containerWidth * dpr;
        canvas.height = containerHeight * dpr;
        canvas.style.width = containerWidth + "px";
        canvas.style.height = containerHeight + "px";
        ctx.scale(dpr, dpr);

        svg = d3
            .select(container)
            .append("svg")
            .attr("width", containerWidth)
            .attr("height", containerHeight)
            .style("position", "absolute")
            .style("top", 0)
            .style("left", 0)
            .style("pointer-events", "none");

        const MIN_ZOOM = 0.1;
        const MAX_ZOOM = 2.0;
        const zoom = d3
            .zoom()
            .scaleExtent([MIN_ZOOM, MAX_ZOOM])
            .on("start", () => {
                canvas.style.cursor = "grabbing";
                hideTooltip();
            })
            .on("end", () => {
                canvas.style.cursor = "grab";
            })
            .on("zoom", (event) => {
                currentTransform = event.transform;
                hideTooltip();
                draw();
            });

        d3.select(canvas).call(zoom).style("cursor", "grab");

        d3.select(canvas)
            .on("mousemove", handleMouseMove)
            .on("mouseout", () => {
                hoveredNode = null;
                hoveredLink = null;
                canvas.style.cursor = "grab";
                hideTooltip();
                draw();
            })
            .call(
                d3
                    .drag()
                    .filter((event) => event.button === 0)
                    .on("start", handleDragStart)
                    .on("drag", handleDragMove)
                    .on("end", handleDragEnd),
            );

        createLegend();
        createScalabilityNote();
        draw();
    }

    function createScalabilityNote() {
        if (!svg) return;
        
        // Remove existing note if any
        svg.select(".scalability-note").remove();
        
        const note = svg
            .append("g")
            .attr("class", "scalability-note")
            .attr("transform", `translate(12,${containerHeight - 60})`);
        
        note
            .append("rect")
            .attr("width", 460)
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
            .text("Rendered on Canvas to avoid DOM overhead. ");
        note
            .append("text")
            .attr("x", 10)
            .attr("y", 46)
            .attr("fill", "#555")
            .attr("font-size", "10px")
            .text("Filters reduce drawing load and keep interactions smooth.");
    }

    function ticked() {
        draw();
    }

    function draw() {
        if (!ctx || !canvas) return;

        ctx.clearRect(0, 0, canvas.width, canvas.height);

        ctx.save();
        ctx.translate(currentTransform.x, currentTransform.y);
        ctx.scale(currentTransform.k, currentTransform.k);

        // Draw links
        links.forEach((d) => {
            const source =
                typeof d.source === "object"
                    ? d.source
                    : nodes.find((n) => n.id === d.source);
            const target =
                typeof d.target === "object"
                    ? d.target
                    : nodes.find((n) => n.id === d.target);
            if (!source || !target || !source.x || !target.x) return;
            if (!passesNodeFilter(source) || !passesNodeFilter(target)) return;

            ctx.beginPath();
            ctx.moveTo(source.x, source.y);
            ctx.lineTo(target.x, target.y);
            ctx.strokeStyle = "rgba(153, 153, 153, 0.6)";
            ctx.lineWidth = Math.sqrt(d.value || 1);
            ctx.stroke();

            drawArrowhead(source.x, source.y, target.x, target.y);
        });

        // Draw nodes
        nodes.forEach((d) => {
            if (!passesNodeFilter(d)) return;
            const r = sizeScale(getIndegree(d));
            const color =
                d?.year !== undefined && d?.year !== null
                    ? colorScale(d.year)
                    : "#999";

            ctx.beginPath();
            ctx.arc(d.x, d.y, r, 0, Math.PI * 2);
            ctx.fillStyle = color;
            ctx.fill();

            if (d === hoveredNode || d === draggedNode) {
                ctx.strokeStyle = "#fff";
                ctx.lineWidth = 1.5;
                ctx.stroke();
            }
        });

        ctx.restore();
    }

    function drawArrowhead(x1, y1, x2, y2) {
        const dx = x2 - x1;
        const dy = y2 - y1;
        const len = Math.sqrt(dx * dx + dy * dy);
        if (len < 1) return;

        const unitX = dx / len;
        const unitY = dy / len;
        const arrowSize = 6;
        const arrowX = x2 - unitX * 12;
        const arrowY = y2 - unitY * 12;

        ctx.save();
        ctx.translate(arrowX, arrowY);
        ctx.rotate(Math.atan2(dy, dx));

        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(-arrowSize, -arrowSize / 2);
        ctx.lineTo(-arrowSize, arrowSize / 2);
        ctx.closePath();
        ctx.fillStyle = "#999";
        ctx.fill();

        ctx.restore();
    }

    function screenToDataCoords(screenX, screenY) {
        const rect = canvas.getBoundingClientRect();
        const x =
            (screenX - rect.left - currentTransform.x) / currentTransform.k;
        const y =
            (screenY - rect.top - currentTransform.y) / currentTransform.k;
        return { x, y };
    }

    function findNodeAt(x, y) {
        let found = null;
        let minDist = Infinity;
        nodes.forEach((d) => {
            if (!passesNodeFilter(d)) return;
            const dx = d.x - x;
            const dy = d.y - y;
            const dist = Math.sqrt(dx * dx + dy * dy);
            const r = sizeScale(getIndegree(d));
            if (dist < r && dist < minDist) {
                minDist = dist;
                found = d;
            }
        });
        return found;
    }

    function findLinkAt(x, y) {
        let found = null;
        let minDist = Infinity;
        links.forEach((d) => {
            const source =
                typeof d.source === "object"
                    ? d.source
                    : nodes.find((n) => n.id === d.source);
            const target =
                typeof d.target === "object"
                    ? d.target
                    : nodes.find((n) => n.id === d.target);
            if (!source || !target || !source.x || !target.x) return;
            if (!passesNodeFilter(source) || !passesNodeFilter(target)) return;

            const dx = target.x - source.x;
            const dy = target.y - source.y;
            const len = Math.sqrt(dx * dx + dy * dy);
            if (len < 1) return;

            const ux = dx / len;
            const uy = dy / len;
            const px = x - source.x;
            const py = y - source.y;
            const proj = px * ux + py * uy;

            if (proj >= 0 && proj <= len) {
                const projX = source.x + ux * proj;
                const projY = source.y + uy * proj;
                const dist = Math.sqrt((x - projX) ** 2 + (y - projY) ** 2);
                if (dist < 3 && dist < minDist) {
                    minDist = dist;
                    found = d;
                }
            }
        });
        return found;
    }

    function passesNodeFilter(d) {
        const y = d?.year;
        const c = getIndegree(d) ?? 0;

        if (y != null) {
            const yearFrom =
                filterYearFrom != null ? Number(filterYearFrom) : null;
            const yearTo = filterYearTo != null ? Number(filterYearTo) : null;
            if (yearFrom != null && !isNaN(yearFrom) && y < yearFrom)
                return false;
            if (yearTo != null && !isNaN(yearTo) && y > yearTo) return false;
        }

        const citedMin = filterCitedMin != null ? Number(filterCitedMin) : null;
        const citedMax = filterCitedMax != null ? Number(filterCitedMax) : null;
        if (citedMin != null && !isNaN(citedMin) && c < citedMin) return false;
        if (citedMax != null && !isNaN(citedMax) && c > citedMax) return false;

        return true;
    }

    function updateFilterBounds() {
        const yearFrom = filterYearFrom != null ? Number(filterYearFrom) : null;
        const yearTo = filterYearTo != null ? Number(filterYearTo) : null;
        const inYear = (n) => {
            const y = n?.year;
            if (y == null) return true;
            if (yearFrom != null && !isNaN(yearFrom) && y < yearFrom)
                return false;
            if (yearTo != null && !isNaN(yearTo) && y > yearTo) return false;
            return true;
        };
        const subset = nodes.filter(inYear);
        const minVal = subset.length
            ? d3.min(subset, (n) => getIndegree(n) ?? 0)
            : 0;
        const maxVal = subset.length
            ? d3.max(subset, (n) => getIndegree(n) ?? 0)
            : 0;
        dynamicCitedMin = isFinite(minVal) ? minVal : 0;
        dynamicCitedMax = isFinite(maxVal) ? maxVal : 0;

        const cm = Number(filterCitedMin);
        const cx = Number(filterCitedMax);
        let newMin = isNaN(cm)
            ? dynamicCitedMin
            : Math.max(dynamicCitedMin, Math.min(cm, dynamicCitedMax));
        let newMax = isNaN(cx)
            ? dynamicCitedMax
            : Math.max(dynamicCitedMin, Math.min(cx, dynamicCitedMax));
        if (newMin > newMax) {
            newMax = newMin;
        }
        filterCitedMin = newMin;
        filterCitedMax = newMax;
    }

    function handleMouseMove(event) {
        const coords = screenToDataCoords(event.clientX, event.clientY);
        const node = findNodeAt(coords.x, coords.y);
        const link = node ? null : findLinkAt(coords.x, coords.y);

        if (node !== hoveredNode || link !== hoveredLink) {
            hoveredNode = node;
            hoveredLink = link;

            if (tooltipTimeout) {
                clearTimeout(tooltipTimeout);
                tooltipTimeout = null;
            }

            if (node) {
                canvas.style.cursor = "pointer";
                tooltipTimeout = setTimeout(async () => {
                    await handleNodeHover(event, node);
                }, 150);
            } else if (link) {
                canvas.style.cursor = "pointer";
                tooltipTimeout = setTimeout(async () => {
                    await handleLinkHover(event, link);
                }, 150);
            } else {
                canvas.style.cursor = "grab";
                hideTooltip();
            }

            draw();
        } else if (hoveredNode || hoveredLink) {
            moveTooltip(event);
        }
    }

    async function handleNodeHover(event, d) {
        try {
            let details = paperCache.get(d.id);
            if (!details) {
                showLoadingTooltip(event);
                const res = await ApiService.getPaperDetails(d.id);
                if (res && res.ok) {
                    details = res;
                    paperCache.set(d.id, details);
                    hideTooltip();
                    showRichTooltip(event, details);
                } else {
                    details = {
                        id: d.id,
                        year: d.year,
                        doctype: d.doctype,
                        team_size: d.team_size,
                        indegree: d.indegree,
                        outdegree: d.outdegree,
                        degree: d.degree,
                        network_cited_by_count: getIndegree(d),
                    };
                    hideTooltip();
                    showRichTooltip(event, details);
                }
            } else {
                showRichTooltip(event, details);
            }
        } catch (e) {
            hideTooltip();
            showRichTooltip(event, d);
        }
    }

    async function handleLinkHover(event, d) {
        try {
            hideTooltip();
            const sourceId =
                typeof d.source === "object" ? d.source.id : d.source;
            const targetId =
                typeof d.target === "object" ? d.target.id : d.target;

            showLinkLoadingTooltip(event, d);

            const [sourceRes, targetRes] = await Promise.all([
                ApiService.getPaperDetails(sourceId),
                ApiService.getPaperDetails(targetId),
            ]);

            const sourceDetails = sourceRes && sourceRes.ok ? sourceRes : null;
            const targetDetails = targetRes && targetRes.ok ? targetRes : null;

            hideTooltip();
            showLinkRichTooltip(event, d, sourceDetails, targetDetails);
        } catch (e) {
            hideTooltip();
            showLinkRichTooltip(event, d, null, null);
        }
    }

    function handleDragStart(event) {
        const coords = screenToDataCoords(
            event.sourceEvent.clientX,
            event.sourceEvent.clientY,
        );
        const node = findNodeAt(coords.x, coords.y);

        if (node) {
            draggedNode = node;
            if (!event.active) simulation.alphaTarget(0.3).restart();
            node.fx = node.x;
            node.fy = node.y;
            hideTooltip();
        }
    }

    function handleDragMove(event) {
        if (!draggedNode) return;
        const coords = screenToDataCoords(
            event.sourceEvent.clientX,
            event.sourceEvent.clientY,
        );
        draggedNode.fx = coords.x;
        draggedNode.fy = coords.y;
    }

    function handleDragEnd(event) {
        if (draggedNode) {
            if (!event.active) simulation.alphaTarget(0);
            draggedNode.fx = null;
            draggedNode.fy = null;
            draggedNode = null;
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

        const merged = tooltipEnter.merge(tooltip).html(`
          <div style="text-align: center;">
            <div style="margin-bottom: 8px;">⏳</div>
            <div>Loading paper details...</div>
          </div>
        `);
        setTooltipPosition(merged, event);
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

        const merged = tooltipEnter.merge(tooltip).html(htmlContent);
        setTooltipPosition(merged, event);
    }

    function showLinkLoadingTooltip(event, d) {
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
            .style("padding", "10px 12px")
            .style("border-radius", "6px")
            .style("font-size", "11px")
            .style("pointer-events", "none")
            .style("z-index", "1000")
            .style("box-shadow", "0 2px 8px rgba(0,0,0,0.4)")
            .style("max-width", "200px")
            .style("line-height", "1.3");

        const merged = tooltipEnter.merge(tooltip).html(`
          <div style="text-align: center;">
            <div style="margin-bottom: 6px;">⏳</div>
            <div>Loading citation details...</div>
          </div>
        `);
        setTooltipPosition(merged, event);
    }

    function showLinkRichTooltip(event, d, sourceDetails, targetDetails) {
        const tooltip = d3
            .select("body")
            .selectAll(".network-tooltip")
            .data([d]);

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
            .style("max-width", "500px")
            .style("line-height", "1.4");

        const sourceId = typeof d.source === "object" ? d.source.id : d.source;
        const targetId = typeof d.target === "object" ? d.target.id : d.target;

        let htmlContent = `<div style="margin-bottom: 8px; font-weight: 600; font-size: 12px;">Citation: ${sourceId} (citing) → ${targetId} (cited)</div>`;

        if (d.year) {
            htmlContent += `<div style="margin-bottom: 8px; color: #ddd;">Year: ${d.year}</div>`;
        }

        // Citing paper info (source)
        if (sourceDetails) {
            htmlContent += `<div style="margin-top: 12px; margin-bottom: 6px; font-weight: 600; font-size: 11px; color: #aaa;">Citing paper:</div>`;
            if (sourceDetails.title) {
                htmlContent += `<div style="margin-bottom: 4px; font-size: 11px;">${sourceDetails.title}</div>`;
            }
            if (sourceDetails.venue) {
                htmlContent += `<div style="margin-bottom: 4px; color: #ccc; font-size: 10px;">${sourceDetails.venue}</div>`;
            }
            if (sourceDetails.authors) {
                htmlContent += `<div style="margin-bottom: 6px; color: #ccc; font-size: 10px;">${sourceDetails.authors}</div>`;
            }
        }

        // Cited paper info (target)
        if (targetDetails) {
            htmlContent += `<div style="margin-top: 12px; margin-bottom: 6px; font-weight: 600; font-size: 11px; color: #aaa;">Cited paper:</div>`;
            if (targetDetails.title) {
                htmlContent += `<div style="margin-bottom: 4px; font-size: 11px;">${targetDetails.title}</div>`;
            }
            if (targetDetails.venue) {
                htmlContent += `<div style="margin-bottom: 4px; color: #ccc; font-size: 10px;">${targetDetails.venue}</div>`;
            }
            if (targetDetails.authors) {
                htmlContent += `<div style="margin-bottom: 6px; color: #ccc; font-size: 10px;">${targetDetails.authors}</div>`;
            }
        }

        const merged = tooltipEnter.merge(tooltip).html(htmlContent);
        setTooltipPosition(merged, event);
    }

    function moveTooltip(event) {
        const sel = d3.select("body").selectAll(".network-tooltip");
        setTooltipPosition(sel, event);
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

    function createLegend() {
        if (!svg) return;

        const defs = svg.append("defs");
        defs.append("marker")
            .attr("id", "arrowhead-legend")
            .attr("viewBox", "0 -5 10 10")
            .attr("refX", 12)
            .attr("refY", 0)
            .attr("orient", "auto")
            .attr("markerWidth", 6)
            .attr("markerHeight", 6)
            .attr("markerUnits", "strokeWidth")
            .append("path")
            .attr("d", "M0,-5L10,0L0,5")
            .attr("fill", "#999");

        const legend = svg
            .append("g")
            .attr("class", "legend")
            .attr("transform", "translate(12,12)");
        const legendWidth = 260;
        const titleY = 16;
        const row1Y = 38;
        const row2Top = 64;
        const row3Y = 100;

        legend
            .append("rect")
            .attr("width", legendWidth)
            .attr("height", 118)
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

        const rSmall = Math.max(3, sizeScale(0));
        const rLarge = Math.max(
            rSmall + 3,
            sizeScale(d3.max(nodes, getIndegree) || 1),
        );
        const bubble2X = 22 + rSmall + rLarge + 10;
        legend
            .append("circle")
            .attr("cx", 22)
            .attr("cy", row1Y)
            .attr("r", rSmall)
            .attr("fill", "#9e9e9e")
            .attr("stroke", "#fff");
        legend
            .append("circle")
            .attr("cx", bubble2X)
            .attr("cy", row1Y)
            .attr("r", rLarge)
            .attr("fill", "#9e9e9e")
            .attr("stroke", "#fff");
        legend
            .append("text")
            .attr("x", bubble2X + rLarge + 10)
            .attr("y", row1Y + 4)
            .attr("fill", "#555")
            .attr("font-size", 11)
            .text("Node size = cited count");

        const midYear = (yMin + yMax) / 2;
        const grad = svg
            .append("defs")
            .append("linearGradient")
            .attr("id", "year-gradient-canvas")
            .attr("x1", "0%")
            .attr("x2", "100%");
        grad.append("stop")
            .attr("offset", "0%")
            .attr("stop-color", colorScale(yMin));
        grad.append("stop")
            .attr("offset", "50%")
            .attr("stop-color", colorScale(midYear));
        grad.append("stop")
            .attr("offset", "100%")
            .attr("stop-color", colorScale(yMax));

        const gradX = 60;
        const gradW = legendWidth - gradX - 14;
        legend
            .append("text")
            .attr("x", 10)
            .attr("y", row2Top + 8)
            .attr("fill", "#555")
            .attr("font-size", 11)
            .text("Year");
        legend
            .append("rect")
            .attr("x", gradX)
            .attr("y", row2Top)
            .attr("width", gradW)
            .attr("height", 10)
            .attr("fill", "url(#year-gradient-canvas)")
            .attr("stroke", "#ddd");
        legend
            .append("text")
            .attr("x", gradX)
            .attr("y", row2Top + 24)
            .attr("fill", "#777")
            .attr("font-size", 10)
            .text(String(yMin));
        legend
            .append("text")
            .attr("x", gradX + gradW)
            .attr("y", row2Top + 24)
            .attr("text-anchor", "end")
            .attr("fill", "#777")
            .attr("font-size", 10)
            .text(String(yMax));

        legend
            .append("line")
            .attr("x1", 22)
            .attr("x2", 100)
            .attr("y1", row3Y)
            .attr("y2", row3Y)
            .attr("stroke", "#999")
            .attr("stroke-width", 2)
            .attr("marker-end", "url(#arrowhead-legend)");
    }

    function setupResizeObserver() {
        if (!container) return;
        if (resizeObserver) {
            try {
                resizeObserver.disconnect();
            } catch (_) {}
        }
        resizeObserver = new ResizeObserver(() => {
            if (!canvas || !simulation || !container) return;
            const rect = container.getBoundingClientRect();
            const newW = Math.max(0, Math.floor(rect.width)) || width;
            const newH = Math.max(0, Math.floor(rect.height)) || height;
            if (newW === containerWidth && newH === containerHeight) return;
            containerWidth = newW;
            containerHeight = newH;

            const dpr = window.devicePixelRatio || 1;
            canvas.width = containerWidth * dpr;
            canvas.height = containerHeight * dpr;
            canvas.style.width = containerWidth + "px";
            canvas.style.height = containerHeight + "px";
            ctx = canvas.getContext("2d");
            ctx.scale(dpr, dpr);

            if (svg) {
                svg.attr("width", containerWidth).attr(
                    "height",
                    containerHeight,
                );
                // Update scalability note position
                svg.select(".scalability-note")
                    .attr("transform", `translate(12,${containerHeight - 60})`);
            }

            try {
                simulation.force(
                    "center",
                    d3.forceCenter(containerWidth / 2, containerHeight / 2),
                );
                simulation.alphaTarget(0.1).restart();
                setTimeout(() => simulation.alphaTarget(0), 200);
            } catch (_) {}
        });
        resizeObserver.observe(container);
    }
</script>

<div class="force-citation-network" bind:this={container}>
    {#if loading}
        <div class="status">Loading citation network…</div>
    {:else if error}
        <div class="status error">{error}</div>
    {/if}
    {#if !loading && !error}
        <div class="filter-panel">
            <div class="row">
                <label for="yf">Year from</label>
                <input
                    id="yf"
                    type="number"
                    bind:value={filterYearFrom}
                    min={yMin}
                    max={yMax}
                    on:input={() => {
                        updateFilterBounds();
                        draw();
                    }}
                />
                <label for="yt">to</label>
                <input
                    id="yt"
                    type="number"
                    bind:value={filterYearTo}
                    min={yMin}
                    max={yMax}
                    on:input={() => {
                        updateFilterBounds();
                        draw();
                    }}
                />
            </div>
            <div class="row">
                <label for="cm">Cited min</label>
                <input
                    id="cm"
                    type="number"
                    step="1"
                    bind:value={filterCitedMin}
                    min={dynamicCitedMin}
                    max={dynamicCitedMax}
                    on:input={() => {
                        updateFilterBounds();
                        draw();
                    }}
                />
                <label for="cx">max</label>
                <input
                    id="cx"
                    type="number"
                    step="1"
                    bind:value={filterCitedMax}
                    min={dynamicCitedMin}
                    max={dynamicCitedMax}
                    on:input={() => {
                        updateFilterBounds();
                        draw();
                    }}
                />
            </div>
        </div>
    {/if}
</div>
