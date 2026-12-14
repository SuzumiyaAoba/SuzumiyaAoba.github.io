"use client";

import { useEffect, useRef } from "react";
import { DEFAULT_SERIES_COLORS, FALLBACK_SERIES_COLOR } from "./series-colors";
import { select } from "d3-selection";
import { arc, pie } from "d3-shape";
import type { PieArcDatum } from "d3-shape";
import "d3-transition";
import { createChartTooltip } from "./chart-tooltip";
import type { ChartConfig } from "./types";

type PieData = {
  label: string;
  value: number;
};

type Props = {
  data: PieData[];
  title: string;
  config?: ChartConfig;
};

const DEFAULT_CONFIG: NonNullable<Props["config"]> = {};

export const PieChart: React.FC<Props> = ({
  data,
  title,
  config = DEFAULT_CONFIG,
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const colors = config.colors ?? DEFAULT_SERIES_COLORS;

  // 返すクリーンアップが tooltip.hide() と .on(name, null) + remove() で
  // 登録済みハンドラとツールチップを解放する(検出器の既知の誤検知)。
  // react-doctor-disable-next-line effect-needs-cleanup
  useEffect(() => {
    if (!svgRef.current || data.length === 0) {
      return;
    }

    const svg = select(svgRef.current);
    svg.selectAll("*").remove();

    const width = 700;
    const radius = 86; // 55 * 1.25 * 1.25
    const labelRadius = radius * 1.8; // 小さい値用のラベルを収めるため大きく
    const height = labelRadius * 2 + 20; // ラベルを含めた上下のマージン

    const g = svg
      .attr("width", width)
      .attr("height", height)
      .append("g")
      .attr("transform", `translate(${width / 2},${height / 2})`);

    const pieGenerator = pie<PieData>()
      .value((d) => d.value)
      .sort(null);

    const arcGenerator = arc<PieArcDatum<PieData>>()
      .innerRadius(0)
      .outerRadius(radius);

    const arcs = g
      .selectAll(".arc")
      .data(pieGenerator(data))
      .enter()
      .append("g")
      .attr("class", "arc");

    const tooltip = createChartTooltip();
    arcs
      .append("path")
      .attr("d", arcGenerator)
      .style(
        "fill",
        (_d, i) => colors[i % colors.length] ?? FALLBACK_SERIES_COLOR
      )
      .style("stroke", "var(--card)")
      .attr("stroke-width", 2)
      .on("mouseover", function handleMouseOver(event: MouseEvent, d) {
        select(this).transition().duration(200).attr("opacity", 0.7);

        tooltip.show(event, d.data.label, `${d.data.value}%`);
      })
      .on("mouseout", function handleMouseOut() {
        select(this).transition().duration(200).attr("opacity", 1);

        tooltip.hide();
      });

    // リーダー線とラベルを追加
    g.selectAll("polyline")
      .data(pieGenerator(data))
      .enter()
      .append("polyline")
      .attr("stroke", "currentColor")
      .attr("stroke-width", 1)
      .attr("fill", "none")
      .attr("opacity", 0.5)
      .attr("points", (d) => {
        const midAngle = d.startAngle + (d.endAngle - d.startAngle) / 2;

        // 値が小さいほどリーダーラインを長くする
        const { value } = d.data;
        let radiusMultiplier = 1.4; // デフォルト

        if (value < 5) {
          radiusMultiplier = 1.6; // 5%未満の場合はさらに長く
        } else if (value < 8) {
          radiusMultiplier = 1.5; // 8%未満の場合は少し長く
        }

        // outerArcの代わりに動的に計算
        const outerRadius = radius * radiusMultiplier;
        const outerX = outerRadius * Math.cos(midAngle - Math.PI / 2);
        const outerY = outerRadius * Math.sin(midAngle - Math.PI / 2);

        // 水平方向の距離を調整（値に応じて）
        let horizontalMultiplier = 1.5;
        if (value < 5) {
          horizontalMultiplier = 1.9; // 5%未満の場合はさらに外側に
        } else if (value < 8) {
          horizontalMultiplier = 1.7; // 8%未満の場合は少し外側に
        }

        const finalX =
          radius * horizontalMultiplier * (midAngle < Math.PI ? 1 : -1);

        const arcPos = arcGenerator.centroid(d);

        return [arcPos, [outerX, outerY], [finalX, outerY]]
          .map((p) => p.join(","))
          .join(" ");
      });

    // 外側のラベル
    g.selectAll("text.label")
      .data(pieGenerator(data))
      .enter()
      .append("text")
      .attr("class", "label")
      .attr("transform", (d) => {
        const midAngle = d.startAngle + (d.endAngle - d.startAngle) / 2;

        // 値が小さいほどラベルを遠くに配置（リーダーラインと同じ）
        const { value } = d.data;
        let radiusMultiplier = 1.4;

        if (value < 5) {
          radiusMultiplier = 1.6;
        } else if (value < 8) {
          radiusMultiplier = 1.5;
        }

        const outerRadius = radius * radiusMultiplier;
        const outerY = outerRadius * Math.sin(midAngle - Math.PI / 2);

        // 水平方向の距離を調整（値に応じて）
        let horizontalMultiplier = 1.55;

        if (value < 5) {
          horizontalMultiplier = 2; // 5%未満の場合はさらに外側に
        } else if (value < 8) {
          horizontalMultiplier = 1.75; // 8%未満の場合は少し外側に
        }

        const finalX =
          radius * horizontalMultiplier * (midAngle < Math.PI ? 1 : -1);

        return `translate(${finalX},${outerY})`;
      })
      .attr("text-anchor", (d) => {
        const midAngle = d.startAngle + (d.endAngle - d.startAngle) / 2;
        return midAngle < Math.PI ? "start" : "end";
      })
      .attr("font-size", "11px")
      .text((d) => `${d.data.label} (${d.data.value}%)`);
    return () => {
      tooltip.hide();
      svg.selectAll("*").on("mouseover", null).on("mouseout", null).remove();
    };
  }, [data, colors]);

  return (
    <div className="flex flex-col items-center">
      <div className="mb-1 text-base font-bold">{title}</div>
      <svg ref={svgRef} />
    </div>
  );
};
