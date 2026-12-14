"use client";

import { useEffect, useRef } from "react";
import { max } from "d3-array";
import { DEFAULT_SERIES_COLORS, FALLBACK_SERIES_COLOR } from "./series-colors";
import { scaleLinear } from "d3-scale";
import { select } from "d3-selection";
import { appendChartAxes } from "./chart-axes";
import { line } from "d3-shape";
import type { SheetData, MetricGroup, ChartConfig } from "./types";
import { useChartMetrics } from "./use-chart-metrics";
import { MetricLegend } from "./metric-legend";
import { createChartTooltip } from "./chart-tooltip";

type Props = {
  data: SheetData;
  groups?: MetricGroup[];
  config?: ChartConfig;
  excludeHeaders?: string[];
};

const DEFAULT_CONFIG: NonNullable<Props["config"]> = {};

export const LineChart: React.FC<Props> = ({
  data,
  groups,
  config = DEFAULT_CONFIG,
  excludeHeaders,
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const colors = config.colors ?? DEFAULT_SERIES_COLORS;

  const {
    yAxisMin = 0,
    yAxisMax = 100,
    yAxisLabel = "%",
    startYear = 2006,
    labelMap,
  } = config;

  const {
    availableMetrics,
    effectiveGroups,
    selectedMetrics,
    getLabel,
    toggleMetric,
    toggleGroup,
  } = useChartMetrics({ data, groups, excludeHeaders, labelMap });

  // 返すクリーンアップが tooltip.hide() と .on(name, null) + remove() で
  // 登録済みハンドラとツールチップを解放する(検出器の既知の誤検知)。
  // react-doctor-disable-next-line effect-needs-cleanup
  useEffect(() => {
    if (!svgRef.current) {
      return;
    }

    const svg = select(svgRef.current);
    svg.selectAll("*").remove();
    if (selectedMetrics.length === 0) {
      return;
    }

    const margin = { top: 20, right: 20, bottom: 60, left: 80 };
    const width = 700 - margin.left - margin.right;
    const height = 500 - margin.top - margin.bottom;

    const g = svg
      .attr("width", width + margin.left + margin.right)
      .attr("height", height + margin.top + margin.bottom)
      .append("g")
      .attr("transform", `translate(${margin.left},${margin.top})`);

    const parseData = data.series
      .filter((d) =>
        selectedMetrics.some((metric) => Number.isFinite(d.values[metric]))
      )
      .map((d) => ({
        year: Number.parseInt(d.year, 10),
        values: d.values,
      }));

    if (parseData.length === 0) {
      return;
    }

    const maxYear = max(parseData, (d) => d.year) ?? 2025;
    const x = scaleLinear().domain([startYear, maxYear]).range([0, width]);

    const y = scaleLinear().domain([yAxisMin, yAxisMax]).range([height, 0]);

    appendChartAxes<number>(g, { x, y, width, height, yAxisLabel });

    const tooltip = createChartTooltip();
    for (const metric of selectedMetrics) {
      const metricIndex = availableMetrics.indexOf(metric);
      const colorIndex = Math.max(metricIndex, 0);
      const strokeColor =
        colors[colorIndex % colors.length] ?? FALLBACK_SERIES_COLOR;
      const metricData = parseData.filter((d) =>
        Number.isFinite(d.values[metric])
      );

      const lineGenerator = line<(typeof parseData)[0]>()
        .defined((d) => Number.isFinite(d.values[metric]))
        .x((d) => x(d.year))
        .y((d) => y(d.values[metric] ?? 0));

      g.append("path")
        .datum(parseData)
        .attr("fill", "none")
        .style("stroke", strokeColor)
        .attr("stroke-width", 2)
        .attr("d", lineGenerator);

      for (const d of metricData) {
        g.append("circle")
          .attr("cx", x(d.year))
          .attr("cy", y(d.values[metric] ?? 0))
          .attr("r", 4)
          .style("fill", strokeColor)
          .on("mouseover", function handleMouseOver(event: MouseEvent) {
            tooltip.show(
              event,
              `${d.year}年`,
              `${getLabel(metric)}: ${d.values[metric]}${yAxisLabel}`
            );

            select(this).attr("r", 6);
          })
          .on("mouseout", function handleMouseOut() {
            tooltip.hide();
            select(this).attr("r", 4);
          });
      }
    }
    return () => {
      tooltip.hide();
      svg.selectAll("*").on("mouseover", null).on("mouseout", null).remove();
    };
  }, [
    data,
    selectedMetrics,
    startYear,
    yAxisMin,
    yAxisMax,
    yAxisLabel,
    colors,
    getLabel,
    availableMetrics,
  ]);

  return (
    <div className="my-8">
      <div className="mb-4 text-center text-base font-bold">
        {data.metadata.title.replace(/^[0-9]+[\s.、]*/u, "")}
      </div>
      <div className="overflow-x-auto">
        <svg ref={svgRef} />
      </div>

      <div className="mt-4 space-y-4">
        {effectiveGroups.map((group) => (
          <div key={group.name || "default"}>
            {group.name && (
              <button
                type="button"
                className="mb-2 cursor-pointer border-none bg-transparent p-0 text-left text-sm font-semibold hover:text-brand"
                onClick={() => toggleGroup(group.metrics)}
              >
                {group.name}
              </button>
            )}
            <div className="flex flex-wrap gap-4">
              <MetricLegend
                metrics={group.metrics}
                availableMetrics={availableMetrics}
                selectedMetrics={selectedMetrics}
                colors={colors}
                getLabel={getLabel}
                onToggle={toggleMetric}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
