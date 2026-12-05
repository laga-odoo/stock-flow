export const FLOW_NODE = {
    headerHeight: 84,
    anchor: 30,
    lineHeight: 28,
    sectionHeight: 24,
    footerHeight: 7,
    maxLines: 5,
};

/**
 * @typedef {Object} FlowGraph
 * @property {Object[]} nodes the documents, with the `rows` to display and their `height`
 * @property {Object[]} links the links between two documents, each one gathering the links
 *  between their lines
 * @property {[string, string][]} stacks pairs of a document and its backorder
 * @property {Object[]} groups the documents handled together, with their `nodeIds` and `lineIds`
 * @property {Map<string, string>} nodeIdOfLine
 * @property {Map<string, string[]>} nextLineIds
 * @property {Map<string, string[]>} previousLineIds
 */

/**
 * @param {Object} data result of `stock.flow.report.get_flow`
 * @returns {FlowGraph}
 */
export function buildFlowGraph(data) {
    const nodeIdOfLine = new Map();
    const statusOfLine = new Map();
    const nodes = data.nodes.map((node) => {
        for (const line of node.lines) {
            nodeIdOfLine.set(line.id, node.id);
            statusOfLine.set(line.id, line.status);
        }
        const rows = getRows(node.lines);
        const rowsHeight = rows.reduce((height, row) => height + row.height, 0);
        return {
            ...node,
            rows,
            height:
                FLOW_NODE.headerHeight + (rows.length ? rowsHeight + FLOW_NODE.footerHeight : 0),
        };
    });

    const links = new Map();
    const nextLineIds = new Map();
    const previousLineIds = new Map();
    for (const { source, target, type } of data.links) {
        nextLineIds.set(source, [...(nextLineIds.get(source) || []), target]);
        previousLineIds.set(target, [...(previousLineIds.get(target) || []), source]);
        const sourceNodeId = nodeIdOfLine.get(source);
        const targetNodeId = nodeIdOfLine.get(target);
        if (sourceNodeId === targetNodeId) {
            continue;
        }
        const id = `${sourceNodeId}>${targetNodeId}`;
        const link = links.get(id) || {
            id,
            source: sourceNodeId,
            target: targetNodeId,
            types: new Set(),
            lineLinks: [],
            isDone: true,
        };
        link.types.add(type);
        link.lineLinks.push({ source, target });
        link.isDone &&= statusOfLine.get(type === "order" ? target : source) === "done";
        links.set(id, link);
    }
    for (const link of links.values()) {
        link.type = ["move", "return", "order"].find((type) => link.types.has(type));
    }
    const nodeOf = new Map(nodes.map((node) => [node.id, node]));
    const groups = (data.groups || []).map((group) => {
        const groupNodes = group.node_ids.map((id) => nodeOf.get(id)).filter(Boolean);
        return {
            ...group,
            nodeIds: groupNodes.map((node) => node.id),
            lineIds: groupNodes.flatMap((node) => node.lines.map((line) => line.id)),
        };
    });
    return {
        nodes,
        links: [...links.values()],
        stacks: nodes
            .filter((node) => node.backorder_of)
            .map((node) => [node.backorder_of, node.id]),
        groups: groups.filter((group) => group.nodeIds.length),
        nodeIdOfLine,
        nextLineIds,
        previousLineIds,
    };
}

function getRows(lines) {
    const sections = Map.groupBy(lines, (line) => line.section || "");
    const rows = [];
    for (const [section, sectionLines] of sections) {
        if (section) {
            rows.push({ id: `section_${section}`, section, height: FLOW_NODE.sectionHeight });
        }
        const hiddenCount = Math.max(0, sectionLines.length - FLOW_NODE.maxLines);
        // the last visible row is given up to tell how many lines are hidden
        const visibleLines = hiddenCount
            ? sectionLines.slice(0, FLOW_NODE.maxLines - 1)
            : sectionLines;
        for (const line of visibleLines) {
            rows.push({ id: line.id, line, height: FLOW_NODE.lineHeight });
        }
        if (hiddenCount) {
            rows.push({
                id: `more_${section}`,
                hiddenCount: hiddenCount + 1,
                height: FLOW_NODE.lineHeight,
            });
        }
    }
    return rows;
}

/**
 * @param {FlowGraph} graph
 * @param {string[]} lineIds
 * @returns {Set<string>} the given lines, the lines their stock comes from and the lines it goes to
 */
export function getLineage(graph, lineIds) {
    const lineage = new Set(lineIds);
    for (const linkedLineIds of [graph.previousLineIds, graph.nextLineIds]) {
        const visited = new Set(lineIds);
        const toVisit = [...lineIds];
        while (toVisit.length) {
            for (const lineId of linkedLineIds.get(toVisit.pop()) || []) {
                if (!visited.has(lineId)) {
                    visited.add(lineId);
                    lineage.add(lineId);
                    toVisit.push(lineId);
                }
            }
        }
    }
    return lineage;
}
