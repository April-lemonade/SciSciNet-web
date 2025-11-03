<script>
  import CoordinatedDashboard from "./lib/CoordinatedDashboard.svelte";
  import ForceCitationNetwork from "./lib/ForceCitationNetwork.svelte";
  import ForceCoauthorNetwork from "./lib/ForceCoauthorNetwork.svelte";
  import BundledCitationNetwork from "./lib/BundledCitationNetwork.svelte";
  import * as d3 from "d3";

  let activeTab = "force";
  const tabs = [
    { id: "force", label: "Force Citation" },
    { id: "bundled", label: "Bundled Citation" },
    { id: "force-coauthor", label: "Force Co-author" },
    { id: "dashboard", label: "Coordinated Dashboards" },
  ];

  function selectTab(id) {
    activeTab = id;
    // Hide all tooltips when switching tabs
    hideAllTooltips();
  }

  function hideAllTooltips() {
    try {
      d3.selectAll(".network-tooltip").remove();
    } catch (_) {}
  }
</script>

<main>
  <div class="tabbar">
    {#each tabs as t}
      <button
        class="tab {activeTab === t.id ? 'active' : ''}"
        on:click={() => selectTab(t.id)}>{t.label}</button
      >
    {/each}
  </div>
  <div class="content">
    {#if activeTab === "force"}
      <ForceCitationNetwork />
    {:else if activeTab === "bundled"}
      <BundledCitationNetwork />
    {:else if activeTab === "force-coauthor"}
      <ForceCoauthorNetwork />
    {:else if activeTab === "dashboard"}
      <CoordinatedDashboard />
    {/if}
  </div>
</main>

<style>
  :global(body) {
    margin: 0;
    padding: 0;
    overflow: hidden;
  }

  :global(html) {
    margin: 0;
    padding: 0;
    overflow: hidden;
  }

  main {
    margin: 0;
    padding: 0;
    width: 100vw;
    height: 100vh;
    overflow: hidden;
  }
  .tabbar {
    position: absolute;
    top: 8px;
    left: 8px;
    right: 8px;
    display: flex;
    gap: 8px;
    z-index: 2000;
  }
  .tab {
    background: rgba(255, 255, 255, 0.9);
    border: 1px solid #e0e0e0;
    border-radius: 8px;
    padding: 8px 12px;
    font-size: 14px;
    cursor: pointer;
    color: #333;
    backdrop-filter: blur(4px);
  }
  .tab.active {
    background: #1976d2;
    color: #fff;
    border-color: #1976d2;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
  }
  .content {
    position: absolute;
    top: 48px;
    left: 0;
    right: 0;
    bottom: 0;
  }
</style>
