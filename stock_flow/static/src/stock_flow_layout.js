/**
 * Layered layout of a flow, read from left to right.
 *
 * The nodes are spread over ranks (columns) so that a link always goes to a higher rank, sorted
 * inside their rank to cross as few links as possible, then moved vertically to straighten the
 * links. A link that spans several ranks goes through one waypoint in each rank it crosses, so it
 * never runs behind a node.
 */

export const FLOW_LAYOUT = {
    nodeWidth: 264,
    rankGap: 80,
    nodeGap: 28,
    stackGap: 40,
    laneGap: 22,
    stackInset: 30,
};

const ORDERING_SWEEPS = 24;
const ALIGNMENT_ROUNDS = 12;
const STRAIGHTENING_ROUNDS = 48;
// Weight of a link between two nodes, between a node and a waypoint, between two waypoints: a long
// link stays straight in the ranks it crosses, and bends at its ends rather than moving its nodes.
const LINK_WEIGHTS = [2, 1, 8];

/**
 * @typedef {Object} FlowLayout
 * @property {Map<string, {x: number, y: number}>} positions top left corner of each node
 * @property {{x: number, y: number}[][]} routes points each link goes through, in the order of
 *  `links`. A link going back to a lower or equal rank has its two ends on the right of the nodes.
 * @property {{x: number, y: number}[][]} stackRoutes points joining each pair of `stacks`
 * @property {number} width
 * @property {number} height
 */

/**
 * @param {{id: string, height: number, anchor: number}[]} nodes `anchor` is the distance from the
 *  top of the node to the point its links are attached to
 * @param {{source: string, target: string}[]} links
 * @param {[string, string][]} [stacks] pairs of nodes to keep in the same rank, the second one
 *  right below the first one
 * @param {Partial<typeof FLOW_LAYOUT>} [options]
 * @returns {FlowLayout}
 */
export function computeFlowLayout(nodes, links, stacks = [], options = {}) {
    const config = { ...FLOW_LAYOUT, ...options };
    const stackOf = buildStacks(nodes, stacks);
    const rankOf = rankStacks(stackOf, links);

    const layers = Array.from({ length: Math.max(-1, ...rankOf.values()) + 1 }, () => []);
    const vertexOf = new Map();
    for (const node of nodes) {
        const stack = stackOf.get(node.id);
        const vertex = makeVertex(rankOf.get(stack), node.height, node.anchor);
        Object.assign(vertex, { stack, stackIndex: stack.indexOf(node.id) });
        vertexOf.set(node.id, vertex);
        layers[vertex.rank].push(vertex);
    }
    const linkWaypoints = links.map(({ source, target }) => {
        const waypoints = [];
        const last = vertexOf.get(target);
        let previous = vertexOf.get(source);
        for (let rank = previous.rank + 1; rank < last.rank; rank++) {
            const waypoint = makeVertex(rank, 0, 0);
            layers[rank].push(waypoint);
            connect(previous, waypoint);
            waypoints.push(waypoint);
            previous = waypoint;
        }
        if (previous.rank < last.rank) {
            connect(previous, last);
        }
        return waypoints;
    });

    orderLayers(layers);
    alignLayers(layers, config);

    const rankWidth = config.nodeWidth + config.rankGap;
    const tops = layers.flat().map((vertex) => vertex.y - vertex.anchor);
    const top = tops.length ? Math.min(...tops) : 0;
    const positions = new Map();
    let height = 0;
    for (const [id, vertex] of vertexOf) {
        vertex.x = vertex.rank * rankWidth;
        vertex.y -= top;
        positions.set(id, { x: vertex.x, y: vertex.y - vertex.anchor });
        height = Math.max(height, vertex.y - vertex.anchor + vertex.height);
    }
    const routes = links.map(({ source, target }, index) => {
        const from = vertexOf.get(source);
        const to = vertexOf.get(target);
        const isForward = from.rank < to.rank;
        return [
            { x: from.x + config.nodeWidth, y: from.y },
            ...linkWaypoints[index].flatMap((waypoint) => [
                { x: waypoint.rank * rankWidth, y: waypoint.y - top },
                { x: waypoint.rank * rankWidth + config.nodeWidth, y: waypoint.y - top },
            ]),
            { x: to.x + (isForward ? 0 : config.nodeWidth), y: to.y },
        ];
    });
    const stackRoutes = stacks.map(([upperId, lowerId]) => {
        const upper = vertexOf.get(upperId);
        const lower = vertexOf.get(lowerId);
        const x = upper.x + config.stackInset;
        return [
            { x, y: upper.y - upper.anchor + upper.height },
            { x, y: lower.y - lower.anchor },
        ];
    });
    return {
        positions,
        routes,
        stackRoutes,
        width: Math.max(0, layers.length * rankWidth - config.rankGap),
        height,
    };
}

/**
 * @param {{x: number, y: number}[]} points as given by the routes of `computeFlowLayout`
 * @param {number} [trim] length to leave free before the last point, for an arrow head
 * @returns {string} the `d` attribute of an SVG path
 */
export function getFlowPath(points, trim = 0) {
    const last = points.at(-1);
    const isForward = points.at(-2).x < last.x;
    if (!isForward) {
        const [from] = points;
        const reach = Math.max(from.x, last.x) + 56;
        const end = `${last.x + trim},${last.y}`;
        return `M${from.x},${from.y}C${reach},${from.y} ${reach},${last.y} ${end}`;
    }
    let path = `M${points[0].x},${points[0].y}`;
    for (let index = 1; index < points.length; index += 2) {
        const from = points[index - 1];
        const to = points[index];
        const isLast = index === points.length - 1;
        const toX = isLast ? to.x - trim : to.x;
        const middle = (from.x + toX) / 2;
        path += `C${middle},${from.y} ${middle},${to.y} ${toX},${to.y}`;
        if (!isLast) {
            path += `H${points[index + 1].x}`;
        }
    }
    return path;
}

function makeVertex(rank, height, anchor) {
    return { rank, height, anchor, previous: [], next: [], stack: null, stackIndex: 0, y: 0 };
}

function connect(from, to) {
    const weight = LINK_WEIGHTS[Number(!from.stack) + Number(!to.stack)];
    from.next.push({ vertex: to, weight });
    to.previous.push({ vertex: from, weight });
}

/**
 * @returns {Map<string, string[]>} for each node, the ids of the nodes to keep with it in one
 *  rank, from top to bottom
 */
function buildStacks(nodes, stacks) {
    const lowerIds = new Map();
    const stacked = new Set();
    for (const [upperId, lowerId] of stacks) {
        lowerIds.set(upperId, [...(lowerIds.get(upperId) || []), lowerId]);
        stacked.add(lowerId);
    }
    const stackOf = new Map();
    const pile = (id, stack) => {
        if (stackOf.has(id)) {
            return;
        }
        stack.push(id);
        stackOf.set(id, stack);
        for (const lowerId of lowerIds.get(id) || []) {
            pile(lowerId, stack);
        }
    };
    for (const node of nodes) {
        if (!stacked.has(node.id)) {
            pile(node.id, []);
        }
    }
    for (const node of nodes) {
        pile(node.id, []);
    }
    return stackOf;
}

/**
 * @returns {Map<string[], number>} the rank of each stack
 */
function rankStacks(stackOf, links) {
    const stacks = [...new Set(stackOf.values())];
    const successors = new Map(stacks.map((stack) => [stack, new Set()]));
    const predecessorCount = new Map(stacks.map((stack) => [stack, 0]));
    for (const { source, target } of links) {
        if (stackOf.get(source) !== stackOf.get(target)) {
            successors.get(stackOf.get(source)).add(stackOf.get(target));
        }
    }
    const ordered = [];
    const visiting = new Set();
    const visited = new Set();
    const visit = (stack) => {
        visiting.add(stack);
        for (const successor of [...successors.get(stack)]) {
            if (visiting.has(successor)) {
                // this link closes a cycle: the ranks are computed without it
                successors.get(stack).delete(successor);
            } else if (!visited.has(successor)) {
                visit(successor);
            }
        }
        visiting.delete(stack);
        visited.add(stack);
        ordered.unshift(stack);
    };
    for (const stack of stacks) {
        if (!visited.has(stack)) {
            visit(stack);
        }
    }
    const rankOf = new Map(stacks.map((stack) => [stack, 0]));
    for (const stack of ordered) {
        for (const successor of successors.get(stack)) {
            rankOf.set(successor, Math.max(rankOf.get(successor), rankOf.get(stack) + 1));
            predecessorCount.set(successor, predecessorCount.get(successor) + 1);
        }
    }
    for (const stack of ordered.toReversed()) {
        const successorRanks = [...successors.get(stack)].map((successor) => rankOf.get(successor));
        if (successorRanks.length > predecessorCount.get(stack)) {
            rankOf.set(stack, Math.min(...successorRanks) - 1);
        }
    }
    return rankOf;
}

function orderLayers(layers) {
    for (const layer of layers) {
        sortLayer(layer);
    }
    let bestLayers = layers.map((layer) => [...layer]);
    let bestCrossings = countCrossings(layers);
    for (let sweep = 0; sweep < ORDERING_SWEEPS && bestCrossings; sweep++) {
        const side = sweep % 2 ? "next" : "previous";
        for (const layer of sweep % 2 ? layers.toReversed() : layers) {
            sortLayer(layer, side);
        }
        const crossings = countCrossings(layers);
        if (crossings < bestCrossings) {
            bestLayers = layers.map((layer) => [...layer]);
            bestCrossings = crossings;
        }
    }
    for (const [rank, layer] of bestLayers.entries()) {
        layers[rank] = layer;
        setIndexes(layer);
    }
}

function setIndexes(layer) {
    for (const [index, vertex] of layer.entries()) {
        vertex.index = index;
    }
}

/**
 * Sort the vertices of a layer on the mean position of their neighbors on the given side, the
 * vertices of a stack staying together.
 */
function sortLayer(layer, side) {
    setIndexes(layer);
    const keys = new Map();
    for (const vertex of layer) {
        const neighbors = side ? vertex[side] : [];
        const position = neighbors.length
            ? neighbors.reduce((sum, { vertex }) => sum + vertex.index, 0) / neighbors.length
            : vertex.index;
        const key = keys.get(vertex.stack) || { position: 0, count: 0, first: vertex.index };
        key.position += position;
        key.count++;
        keys.set(vertex.stack || vertex, key);
    }
    const getKey = (vertex) => keys.get(vertex.stack || vertex);
    layer.sort((a, b) => {
        const keyA = getKey(a);
        const keyB = getKey(b);
        return (
            keyA.position / keyA.count - keyB.position / keyB.count ||
            keyA.first - keyB.first ||
            a.stackIndex - b.stackIndex ||
            a.index - b.index
        );
    });
    setIndexes(layer);
}

function countCrossings(layers) {
    let crossings = 0;
    for (const layer of layers) {
        const ends = layer.flatMap((vertex) =>
            vertex.next.map((next) => [vertex.index, next.vertex.index])
        );
        for (const [index, [fromA, toA]] of ends.entries()) {
            for (const [fromB, toB] of ends.slice(index + 1)) {
                if ((fromA - fromB) * (toA - toB) < 0) {
                    crossings++;
                }
            }
        }
    }
    return crossings;
}

/**
 * Set `y`, the position of the anchor of each vertex, as close as possible to the anchors of the
 * vertices it is linked to.
 */
function alignLayers(layers, config) {
    for (const layer of layers) {
        let offset = 0;
        for (const [index, vertex] of layer.entries()) {
            const above = layer[index - 1];
            if (above) {
                const gap = getGap(above, vertex, config);
                offset += above.height - above.anchor + gap + vertex.anchor;
            }
            vertex.offset = offset;
            vertex.y = offset;
        }
    }
    for (let round = 0; round < ALIGNMENT_ROUNDS + STRAIGHTENING_ROUNDS; round++) {
        for (const layer of round % 2 ? layers.toReversed() : layers) {
            alignLayer(layer, round >= ALIGNMENT_ROUNDS);
        }
    }
    for (const vertex of layers.flat()) {
        vertex.y = Math.round(vertex.y);
    }
}

function getGap(above, below, config) {
    if (!above.stack || !below.stack) {
        return config.laneGap;
    }
    return above.stack === below.stack ? config.stackGap : config.nodeGap;
}

/**
 * Move the vertices of a layer to the weighted mean of their neighbors. As they cannot overlap
 * nor change order, vertices that would do so are moved as one block to the mean of that block
 * (pool adjacent violators algorithm).
 *
 * @param {Object[]} layer
 * @param {boolean} isStraightening weigh a neighbor by the inverse of its distance, so that a
 *  vertex lines up with some of its neighbors instead of standing halfway between all of them
 */
function alignLayer(layer, isStraightening) {
    const blocks = [];
    for (const [index, vertex] of layer.entries()) {
        const neighbors = [...vertex.previous, ...vertex.next];
        let block = { weight: 1e-3, total: 1e-3 * (vertex.y - vertex.offset), size: 1 };
        for (const neighbor of neighbors) {
            const distance = Math.abs(neighbor.vertex.y - vertex.y);
            const weight = neighbor.weight / (isStraightening ? Math.max(1, distance) : 1);
            block.weight += weight;
            block.total += weight * (neighbor.vertex.y - vertex.offset);
        }
        let isTied = Boolean(vertex.stack) && layer[index - 1]?.stack === vertex.stack;
        while (
            blocks.length &&
            (isTied || blocks.at(-1).total / blocks.at(-1).weight > block.total / block.weight)
        ) {
            const above = blocks.pop();
            block = {
                weight: above.weight + block.weight,
                total: above.total + block.total,
                size: above.size + block.size,
            };
            isTied = false;
        }
        blocks.push(block);
    }
    let index = 0;
    for (const block of blocks) {
        for (const vertex of layer.slice(index, index + block.size)) {
            vertex.y = block.total / block.weight + vertex.offset;
        }
        index += block.size;
    }
}
