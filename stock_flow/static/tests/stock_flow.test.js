import { describe, expect, test } from "@odoo/hoot";
import { buildFlowGraph, FLOW_NODE, getLineage } from "@stock_flow/stock_flow_graph";
import { computeFlowLayout, FLOW_LAYOUT } from "@stock_flow/stock_flow_layout";

describe.current.tags("headless");

const RANK_WIDTH = FLOW_LAYOUT.nodeWidth + FLOW_LAYOUT.rankGap;

function makeNodes(...ids) {
    return ids.map((id) => ({ id, height: 120, anchor: 30 }));
}

function makeLinks(...pairs) {
    return pairs.map(([source, target]) => ({ source, target }));
}

function makeData() {
    const line = (id, extra) => ({
        id,
        name: id,
        quantity: 1,
        demand: 1,
        uom: "Units",
        status: "done",
        ...extra,
    });
    return {
        nodes: [
            { id: "receipt", lines: [line("receipt_a"), line("receipt_b")] },
            {
                id: "production",
                lines: [
                    line("component_a", { section: "Components" }),
                    line("component_b", { section: "Components" }),
                    line("product", { section: "Products", status: "ready" }),
                ],
            },
            { id: "delivery", lines: [line("delivery_product", { status: "waiting" })] },
            { id: "backorder", backorder_of: "receipt", lines: [line("receipt_c")] },
        ],
        links: [
            { source: "receipt_a", target: "component_a", type: "move" },
            { source: "receipt_b", target: "component_b", type: "move" },
            { source: "component_a", target: "product", type: "production" },
            { source: "component_b", target: "product", type: "production" },
            { source: "product", target: "delivery_product", type: "move" },
        ],
    };
}

test("a chain of nodes is laid out on one straight line", () => {
    const { positions, routes, width } = computeFlowLayout(
        makeNodes("a", "b", "c"),
        makeLinks(["a", "b"], ["b", "c"])
    );
    expect([...positions.values()]).toEqual([
        { x: 0, y: 0 },
        { x: RANK_WIDTH, y: 0 },
        { x: 2 * RANK_WIDTH, y: 0 },
    ]);
    expect(routes[0]).toEqual([
        { x: FLOW_LAYOUT.nodeWidth, y: 30 },
        { x: RANK_WIDTH, y: 30 },
    ]);
    expect(width).toBe(2 * RANK_WIDTH + FLOW_LAYOUT.nodeWidth);
});

test("a node with no predecessor stays next to the node it feeds", () => {
    const { positions } = computeFlowLayout(
        makeNodes("a", "b", "c", "late"),
        makeLinks(["a", "b"], ["b", "c"], ["late", "c"])
    );
    expect(positions.get("late").x).toBe(positions.get("b").x);
    expect(positions.get("late").y).not.toBe(positions.get("b").y);
});

test("a link spanning several ranks goes around the nodes it passes", () => {
    const { positions, routes } = computeFlowLayout(
        makeNodes("a", "b", "c"),
        makeLinks(["a", "b"], ["b", "c"], ["a", "c"])
    );
    const route = routes[2];
    expect(route).toHaveLength(4);
    expect(route[1].x).toBe(positions.get("b").x);
    expect(route[2].x).toBe(positions.get("b").x + FLOW_LAYOUT.nodeWidth);
    expect(route[1].y).toBe(route[2].y);
    const isOutsideNode =
        route[1].y < positions.get("b").y || route[1].y > positions.get("b").y + 120;
    expect(isOutsideNode).toBe(true);
});

test("stacked nodes share a rank, the second one right below the first one", () => {
    const { positions, stackRoutes } = computeFlowLayout(
        makeNodes("a", "between", "backorder", "b"),
        makeLinks(["a", "b"], ["between", "b"], ["backorder", "b"]),
        [["a", "backorder"]]
    );
    expect(positions.get("backorder").x).toBe(positions.get("a").x);
    expect(positions.get("backorder").y).toBe(positions.get("a").y + 120 + FLOW_LAYOUT.stackGap);
    expect(stackRoutes).toEqual([
        [
            { x: FLOW_LAYOUT.stackInset, y: positions.get("a").y + 120 },
            { x: FLOW_LAYOUT.stackInset, y: positions.get("backorder").y },
        ],
    ]);
});

test("a cycle is laid out, with a link coming back from the right", () => {
    const { positions, routes } = computeFlowLayout(
        makeNodes("a", "b"),
        makeLinks(["a", "b"], ["b", "a"])
    );
    expect(positions.get("b").x).toBe(RANK_WIDTH);
    expect(routes[1]).toEqual([
        { x: RANK_WIDTH + FLOW_LAYOUT.nodeWidth, y: 30 },
        { x: FLOW_LAYOUT.nodeWidth, y: 30 },
    ]);
});

test("the links between lines are gathered by pair of documents", () => {
    const graph = buildFlowGraph(makeData());
    expect(
        graph.links.map(({ id, type, isDone, lineLinks }) => [id, type, isDone, lineLinks.length])
    ).toEqual([
        ["receipt>production", "move", true, 2],
        ["production>delivery", "move", false, 1],
    ]);
    expect(graph.stacks).toEqual([["receipt", "backorder"]]);
});

test("a node shows its lines by section and its height follows", () => {
    const data = makeData();
    data.nodes[2].lines = ["a", "b", "c", "d", "e", "f", "g"].map((id) => ({ id }));
    const [, production, delivery] = buildFlowGraph(data).nodes;
    expect(production.rows.map((row) => row.section || row.line.id)).toEqual([
        "Components",
        "component_a",
        "component_b",
        "Products",
        "product",
    ]);
    expect(production.height).toBe(
        FLOW_NODE.headerHeight +
            2 * FLOW_NODE.sectionHeight +
            3 * FLOW_NODE.lineHeight +
            FLOW_NODE.footerHeight
    );
    expect(delivery.rows.map((row) => row.line?.id || row.hiddenCount)).toEqual([
        "a",
        "b",
        "c",
        "d",
        3,
    ]);
});

test("the lineage of a line goes through a production, not to its siblings", () => {
    const graph = buildFlowGraph(makeData());
    expect([...getLineage(graph, ["receipt_a"])].sort()).toEqual([
        "component_a",
        "delivery_product",
        "product",
        "receipt_a",
    ]);
    expect([...getLineage(graph, ["delivery_product"])].sort()).toEqual([
        "component_a",
        "component_b",
        "delivery_product",
        "product",
        "receipt_a",
        "receipt_b",
    ]);
});
