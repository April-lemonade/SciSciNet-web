<script>
  import { onMount, onDestroy, tick } from "svelte";
  import * as d3 from "d3";
  import { ApiService } from "./api.js";

  let timelineContainer;
  let histogramContainer;
  let timelineSvg;
  let histogramSvg;
  let timelineData = [];
  let histogramData = [];
  let selectedYear = null;
  let loading = true;
  let error = null;

  $: if (timelineData.length > 0 && timelineContainer) {
    createTimelineChart();
  }

  $: if (histogramData.length > 0 && histogramContainer) {
    createHistogramChart();
  }

  const margin = { top: 0, right: 40, bottom: 35, left: 80 };
  const timelineHeight = 80;
  const histogramHeight = 380;

  onMount(() => {
    loadData();

    const handleResize = () => {
      if (timelineData.length > 0 && timelineContainer) {
        createTimelineChart();
      }
      if (histogramData.length > 0 && histogramContainer) {
        createHistogramChart();
      }
    };

    window.addEventListener("resize", handleResize);

    return () => {
      window.removeEventListener("resize", handleResize);
    };
  });

  onDestroy(() => {
    if (timelineSvg) {
      d3.select(timelineSvg).selectAll("*").remove();
    }
    if (histogramSvg) {
      d3.select(histogramSvg).selectAll("*").remove();
    }
  });

  async function loadData() {
    try {
      loading = true;
      error = null;

      const timelineResponse = await ApiService.getTimelineData({
        year_from: 2015,
        year_to: 2025,
      });
      timelineData = timelineResponse.timeline;

      const histogramResponse = await ApiService.getPatentHistogramData({
        year_from: 2015,
        year_to: 2025,
      });
      histogramData = histogramResponse.histogram;

      await tick();

      loading = false;
    } catch (err) {
      error = err.message;
      loading = false;
    }
  }

  async function onTimelineClick(event, d) {
    if (selectedYear === d.year) {
      selectedYear = null;
      try {
        const histogramResponse = await ApiService.getPatentHistogramData({
          year_from: 2015,
          year_to: 2025,
        });
        histogramData = histogramResponse.histogram;
        updateHistogramChart();
      } catch (err) {
        error = err.message;
      }
    } else {
      selectedYear = d.year;
      try {
        const histogramResponse = await ApiService.getPatentHistogramData({
          year: d.year,
          year_from: 2015,
          year_to: 2025,
        });
        histogramData = histogramResponse.histogram;
        updateHistogramChart();
      } catch (err) {
        error = err.message;
      }
    }

    updateTimelineSelection();
  }

  function updateTimelineSelection() {
    if (!timelineSvg || !timelineData.length) return;

    const maxPatents = d3.max(timelineData, (d) => d.patent_count) || 1;
    const minPatents = d3.min(timelineData, (d) => d.patent_count) || 0;
    const colorScale = d3
      .scaleLinear()
      .domain([minPatents, maxPatents])
      .range(["#e3f2fd", "#1976d2"]);

    d3.select(timelineSvg)
      .selectAll(".point")
      .attr("stroke", (d) => {
        const color = d3.color(colorScale(d.patent_count));
        return selectedYear === d.year
          ? "#000000"
          : color
            ? color.darker(0.3)
            : "#1565c0";
      })
      .attr("stroke-width", (d) => (selectedYear === d.year ? 3 : 2));
  }

  function createTimelineChart() {
    if (!timelineContainer || !timelineData.length) {
      return;
    }

    d3.select(timelineContainer).selectAll("*").remove();

    const containerWidth = timelineContainer.clientWidth;
    const contentHeight = timelineHeight + 40;
    const svg = d3
      .select(timelineContainer)
      .append("svg")
      .attr("width", containerWidth)
      .attr("height", contentHeight);

    timelineSvg = svg.node();

    const width = containerWidth - margin.left - margin.right;
    const height = timelineHeight - margin.top - margin.bottom;

    const g = svg
      .append("g")
      .attr("transform", `translate(${margin.left},${margin.top})`);

    const xScale = d3
      .scaleLinear()
      .domain(d3.extent(timelineData, (d) => d.year))
      .range([0, width]);

    const yScale = d3.scaleLinear().domain([0, 1]).range([height, 0]);

    const maxPatents = d3.max(timelineData, (d) => d.patent_count) || 1;
    const minPatents = d3.min(timelineData, (d) => d.patent_count) || 0;

    const colorScale = d3
      .scaleLinear()
      .domain([minPatents, maxPatents])
      .range(["#e3f2fd", "#1976d2"]);

    g.selectAll(".point")
      .data(timelineData)
      .enter()
      .append("circle")
      .attr("class", "point")
      .attr("cx", (d) => xScale(d.year))
      .attr("cy", height)
      .attr("r", (d) => Math.max(4, Math.sqrt(d.paper_count) * 0.5))
      .attr("fill", (d) => colorScale(d.patent_count))
      .attr("stroke", (d) => {
        const color = d3.color(colorScale(d.patent_count));
        return color ? color.darker(0.3) : "#1565c0";
      })
      .attr("stroke-width", 2)
      .style("cursor", "pointer")
      .on("click", onTimelineClick)
      .on("mouseover", function (event, d) {
        const color = d3.color(colorScale(d.patent_count));
        const brighterColor = color ? color.brighter(0.3) : "#42a5f5";
        d3.select(this).attr("fill", brighterColor).attr("stroke-width", 3);

        // Show tooltip
        const tooltip = d3
          .select("body")
          .append("div")
          .attr("class", "chart-tooltip")
          .style("position", "absolute")
          .style("background", "rgba(0, 0, 0, 0.8)")
          .style("color", "white")
          .style("padding", "8px")
          .style("border-radius", "4px")
          .style("font-size", "12px")
          .style("pointer-events", "none")
          .style("opacity", 0);

        tooltip.transition().duration(200).style("opacity", 1);

        tooltip
          .html(
            `
          <strong>Year: ${d.year}</strong><br/>
          Papers: ${d.paper_count}<br/>
          Patents: ${d.patent_count}
        `,
          )
          .style("left", event.pageX + 10 + "px")
          .style("top", event.pageY - 10 + "px");
      })
      .on("mouseout", function (event, d) {
        const color = d3.color(colorScale(d.patent_count));
        const fillColor =
          selectedYear === d.year
            ? color
              ? color.brighter(0.3)
              : "#42a5f5"
            : colorScale(d.patent_count);
        d3.select(this).attr("fill", fillColor);

        // Update selection visual
        updateTimelineSelection();

        // Remove tooltip
        d3.selectAll(".chart-tooltip").remove();
      });

    g.append("line")
      .attr("x1", 0)
      .attr("x2", width)
      .attr("y1", height)
      .attr("y2", height)
      .attr("stroke", "#1976d2")
      .attr("stroke-width", 2)
      .style("z-index", -1);

    g.append("g")
      .attr("transform", `translate(0,${height + 25})`)
      .call(
        d3
          .axisBottom(xScale)
          .tickFormat(d3.format("d"))
          .ticks(timelineData.length),
      )
      .style("font-size", "12px")
      .style("color", "#666")
      .selectAll("text")
      .style("font-size", "10px")
      .style("font-weight", "500");

    g.selectAll(".domain").style("display", "none");
    g.selectAll(".tick line").style("display", "none");
  }

  function createHistogramChart() {
    if (!histogramContainer) {
      return;
    }

    if (!histogramData.length) {
      d3.select(histogramContainer).selectAll("*").remove();
      d3.select(histogramContainer)
        .append("div")
        .style("display", "flex")
        .style("align-items", "center")
        .style("justify-content", "center")
        .style("height", `${histogramHeight}px`)
        .style("color", "#666")
        .style("font-size", "14px")
        .text(
          selectedYear ? `No papers for ${selectedYear}` : "No data available",
        );
      return;
    }

    d3.select(histogramContainer).selectAll("*").remove();

    const containerWidth = histogramContainer.clientWidth;
    const svg = d3
      .select(histogramContainer)
      .append("svg")
      .attr("width", containerWidth)
      .attr("height", histogramHeight);

    histogramSvg = svg.node();

    const width = containerWidth - margin.left - margin.right;
    const height = histogramHeight - margin.top - margin.bottom;

    const g = svg
      .append("g")
      .attr("transform", `translate(${margin.left},${margin.top})`);

    const xScale = d3
      .scaleBand()
      .domain(histogramData.map((d) => d.patent_count))
      .range([0, width])
      .padding(0.1);

    const maxFreq = d3.max(histogramData, (d) => d.frequency) || 0;
    const yScale = d3.scaleLinear().domain([0, maxFreq]).range([height, 0]);

    if (maxFreq === 0) {
      d3.select(histogramContainer).selectAll("*").remove();
      d3.select(histogramContainer)
        .append("div")
        .style("display", "flex")
        .style("align-items", "center")
        .style("justify-content", "center")
        .style("height", `${histogramHeight}px`)
        .style("color", "#666")
        .style("font-size", "14px")
        .text(
          selectedYear ? `No papers for ${selectedYear}` : "No data available",
        );
      return;
    }

    g.selectAll(".bar")
      .data(histogramData)
      .enter()
      .append("rect")
      .attr("class", "bar")
      .attr("x", (d) => xScale(d.patent_count))
      .attr("y", (d) => yScale(d.frequency))
      .attr("width", xScale.bandwidth())
      .attr("height", (d) => Math.max(2, height - yScale(d.frequency)))
      .attr("fill", "#1976d2")
      .attr("stroke", "#1565c0")
      .attr("stroke-width", 1)
      .on("mouseover", function (event, d) {
        d3.select(this).attr("fill", "#42a5f5").attr("stroke-width", 2);

        // Show tooltip
        const tooltip = d3
          .select("body")
          .append("div")
          .attr("class", "chart-tooltip")
          .style("position", "absolute")
          .style("background", "rgba(0, 0, 0, 0.8)")
          .style("color", "white")
          .style("padding", "8px")
          .style("border-radius", "4px")
          .style("font-size", "12px")
          .style("pointer-events", "none")
          .style("opacity", 0);

        tooltip.transition().duration(200).style("opacity", 1);

        tooltip
          .html(
            `
          <strong>Patent Count: ${d.patent_count}</strong><br/>
          Number of Papers: ${d.frequency}
        `,
          )
          .style("left", event.pageX + 10 + "px")
          .style("top", event.pageY - 10 + "px");
      })
      .on("mouseout", function (event, d) {
        d3.select(this).attr("fill", "#1976d2").attr("stroke-width", 1);

        // Remove tooltip
        d3.selectAll(".chart-tooltip").remove();
      });

    g.append("g")
      .attr("transform", `translate(0,${height})`)
      .call(d3.axisBottom(xScale).tickFormat(d3.format("d")))
      .style("font-size", "14px")
      .style("color", "#666")
      .selectAll("text")
      .style("font-size", "12px")
      .style("font-weight", "500");

    g.append("g")
      .call(d3.axisLeft(yScale).tickFormat(d3.format("d")))
      .style("font-size", "14px")
      .style("color", "#666")
      .selectAll("text")
      .style("font-size", "12px")
      .style("font-weight", "500");

    g.selectAll(".domain").style("stroke", "#ddd").style("stroke-width", 2);

    g.selectAll(".tick line").style("stroke", "#ddd").style("stroke-width", 1);

    g.append("text")
      .attr("transform", "rotate(-90)")
      .attr("x", 0 - height / 2)
      .attr("y", 0 - margin.left + 20)
      .style("text-anchor", "middle")
      .style("font-size", "16px")
      .style("font-weight", "600")
      .style("fill", "#333")
      .text("Number of Papers");

    g.append("text")
      .attr("transform", `translate(${width / 2}, ${height + margin.bottom})`)
      .style("text-anchor", "middle")
      .style("font-size", "16px")
      .style("font-weight", "600")
      .style("fill", "#333")
      .text("Patent Count");
  }

  function updateHistogramChart() {
    createHistogramChart();
  }
</script>

<div class="dashboard-container">
  {#if loading}
    <div class="loading">Loading dashboard data...</div>
  {:else if error}
    <div class="error">Error: {error}</div>
  {:else}
    <div class="charts-container">
      <div class="chart-section">
        <h3>CS Papers Timeline (Past 10 Years)</h3>
        <p class="chart-description">
          Circle size represents paper count, color depth represents patent
          count. Click to see patent citation distribution for that year.
        </p>
        <div
          class="chart-container timeline"
          bind:this={timelineContainer}
        ></div>
      </div>

      <div class="chart-section">
        <h3>
          Patent Citation Distribution{selectedYear ? ` (${selectedYear})` : ""}
        </h3>
        <p class="chart-description">
          {selectedYear
            ? `Distribution for papers from ${selectedYear}`
            : "Distribution for all papers"}
        </p>
        <div
          class="chart-container histogram"
          bind:this={histogramContainer}
        ></div>
      </div>
    </div>
  {/if}
</div>

<style>
  .dashboard-container {
    padding: 20px 20px 20px 20px;
    background: white;
    height: 100vh;
    overflow-y: auto;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto,
      sans-serif;
  }
  .loading,
  .error {
    text-align: center;
    padding: 40px;
    font-size: 16px;
  }

  .error {
    color: #f44336;
  }

  .charts-container {
    display: flex;
    flex-direction: column;

    max-width: 1400px;
    margin: 0 auto;
  }

  .chart-section {
    margin-bottom: 5px;
  }

  .chart-section h3 {
    margin: 0 0 5px 0;
    color: #333;
    font-size: 16px;
    font-weight: 600;
  }

  .chart-description {
    margin: 0 0 10px 0;
    color: #666;
    font-size: 13px;
  }

  .chart-container {
    width: 100%;
    height: 120px;
  }

  .chart-container.timeline {
    height: 160px;
  }

  .chart-container.histogram {
    height: 350px;
  }

  :global(.chart-tooltip) {
    z-index: 1000;
  }

  @media (max-width: 1200px) {
    .dashboard-container {
      padding: 20px 15px;
    }

    .charts-container {
      gap: 30px;
    }
  }

  @media (max-width: 768px) {
    .charts-container {
      gap: 25px;
    }

    .chart-section {
      padding: 20px;
    }

    .chart-container {
      height: 100px;
      padding: 8px;
    }

    .chart-container.histogram {
      height: 280px;
    }
  }
</style>
