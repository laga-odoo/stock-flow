/**
 * Layered layout of a flow, read from left to right.
 *
 * The nodes are spread over ranks (columns) so that a link always goes to a higher rank, sorted
 * inside their rank to cross as few links as possible, then moved vertically to straighten the
 * links. A link that spans several ranks goes through one waypoint in each rank it crosses, so it
 * never runs behind a node.
 *
 * Nodes can be kept together in one rank: a stack is a node with another one below it, a group
 * is a set of nodes drawn in one frame. Nodes tied this way, directly or not, form a cluster.
 */

export const FLOW_LAYOUT = {
    nodeWidth: 264,
    rankGap: 80,
    nodeGap: 28,
    stackGap: 40,
    laneGap: 22,
    stackInset: 30,
    stackOutset: 18,
    groupGap: 14,
    groupHeader: 34,
    groupPadding: 12,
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
 * @property {{x: number, y: number}[][]} stackRoutes points joining each pair of `stacks`: two
 *  when the second node is right below the first one, else four going around the nodes between
 * @property {{x: number, y: number, width: number, height: number}[]} groupFrames frame of each
 *  of the `groups`, with room for a header above its nodes
 * @property {number} width
 * @property {number} height
 */

/**
 * @param {{id: string, height: number, anchor: number}[]} nodes `anchor` is the distance from the
 *  top of the node to the point its links are attached to
 * @param {{source: string, target: string}[]} links
 * @param {Object} [constraints]
 * @param {[string, string][]} [constraints.stacks] pairs of nodes to keep in the same rank, the
 *  second one below the first one
 * @param {string[][]} [constraints.groups] sets of nodes to keep next to each other in the same
 *  rank. A node is in one group at most.
 * @param {Partial<typeof FLOW_LAYOUT>} [options]
 * @returns {FlowLayout}
 */
export function computeFlowLayout(nodes, links, { stacks = [], groups = [] } = {}, options = {}) {
    const config = { ...FLOW_LAYOUT, ...options };
    const clusterOf = buildClusters(nodes, stacks, groups);
    const rankOf = rankClusters(clusterOf, links);

    const layers = Array.from({ length: Math.max(-1, ...rankOf.values()) + 1 }, () => []);
    const vertexOf = new Map();
    for (const node of nodes) {
        const cluster = clusterOf.get(node.id);
        const vertex = makeVertex(rankOf.get(cluster), node.height, node.anchor);
        Object.assign(vertex, { cluster, clusterIndex: cluster.indexOf(node.id) });
        vertexOf.set(node.id, vertex);
        layers[vertex.rank].push(vertex);
    }
    for (const [upperId, lowerId] of stacks) {
        vertexOf.get(lowerId).upper = vertexOf.get(upperId);
    }
    for (const group of groups) {
        for (const id of group) {
            vertexOf.get(id).group = group;
        }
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
    for (const vertex of layers.flat()) {
        vertex.x = vertex.rank * rankWidth;
        vertex.top = vertex.y - vertex.anchor;
    }
    const groupFrames = groups.map((group) => {
        const vertices = group.map((id) => vertexOf.get(id));
        const top = Math.min(...vertices.map((vertex) => vertex.top)) - config.groupHeader;
        const bottom = Math.max(...vertices.map((vertex) => vertex.top + vertex.height));
        return {
            x: vertices[0].x - config.groupPadding,
            y: top,
            width: config.nodeWidth + 2 * config.groupPadding,
            height: bottom + config.groupPadding - top,
        };
    });
    const boxes = [
        ...groupFrames,
        ...[...vertexOf.values()].map(({ x, top, height }) => ({
            x,
            y: top,
            width: config.nodeWidth,
            height,
        })),
    ];
    const origin = {
        x: Math.min(0, ...boxes.map((box) => box.x)),
        y: boxes.length ? Math.min(...boxes.map((box) => box.y)) : 0,
    };
    const place = ({ x, y }) => ({ x: x - origin.x, y: y - origin.y });

    const positions = new Map();
    for (const [id, vertex] of vertexOf) {
        positions.set(id, place({ x: vertex.x, y: vertex.top }));
    }
    const routes = links.map(({ source, target }, index) => {
        const from = vertexOf.get(source);
        const to = vertexOf.get(target);
        const isForward = from.rank < to.rank;
        return [
            { x: from.x + config.nodeWidth, y: from.y },
            ...linkWaypoints[index].flatMap((waypoint) => [
                { x: waypoint.x, y: waypoint.y },
                { x: waypoint.x + config.nodeWidth, y: waypoint.y },
            ]),
            { x: to.x + (isForward ? 0 : config.nodeWidth), y: to.y },
        ].map(place);
    });
    const stackRoutes = stacks.map(([upperId, lowerId]) => {
        const upper = vertexOf.get(upperId);
        const lower = vertexOf.get(lowerId);
        if (lower.index === upper.index + 1) {
            const x = upper.x + config.stackInset;
            return [
                { x, y: upper.top + upper.height },
                { x, y: lower.top },
            ].map(place);
        }
        const x = upper.x - config.stackOutset;
        return [
            { x: upper.x, y: upper.y },
            { x, y: upper.y },
            { x, y: lower.y },
            { x: lower.x, y: lower.y },
        ].map(place);
    });
    return {
        positions,
        routes,
        stackRoutes,
        groupFrames: groupFrames.map((frame) => ({ ...frame, ...place(frame) })),
        width: Math.max(0, ...boxes.map((box) => box.x + box.width - origin.x)),
        height: Math.max(0, ...boxes.map((box) => box.y + box.height - origin.y)),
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
    return {
        rank,
        height,
        anchor,
        previous: [],
        next: [],
        cluster: null,
        clusterIndex: 0,
        group: null,
        upper: null,
        y: 0,
    };
}

function connect(from, to) {
    const weight = LINK_WEIGHTS[Number(!from.cluster) + Number(!to.cluster)];
    from.next.push({ vertex: to, weight });
    to.previous.push({ vertex: from, weight });
}

/**
 * @returns {Map<string, string[]>} for each node, the ids of the nodes of its cluster, from top to
 *  bottom: the nodes of a group follow each other, and a node comes right below the one it is
 *  stacked on whenever a group does not stand in between
 */
function buildClusters(nodes, stacks, groups) {
    const ids = nodes.map((node) => node.id);
    const lowerIds = new Map(ids.map((id) => [id, []]));
    const upperOf = new Map();
    for (const [upperId, lowerId] of stacks) {
        lowerIds.get(upperId).push(lowerId);
        upperOf.set(lowerId, upperId);
    }
    const groupOf = new Map(groups.flatMap((group) => group.map((id) => [id, group])));

    const clusterOf = new Map(ids.map((id) => [id, [id]]));
    const merge = (idA, idB) => {
        const cluster = clusterOf.get(idA);
        const merged = clusterOf.get(idB);
        if (cluster !== merged) {
            cluster.push(...merged);
            merged.forEach((id) => clusterOf.set(id, cluster));
        }
    };
    stacks.forEach(([upperId, lowerId]) => merge(upperId, lowerId));
    groups.forEach((group) => group.forEach((id) => merge(group[0], id)));

    const placed = new Set();
    const ordered = new Map([...new Set(clusterOf.values())].map((cluster) => [cluster, []]));
    const pile = (id, isLower) => {
        if (placed.has(id)) {
            return;
        }
        const group = groupOf.get(id);
        const isInGroup = (otherId) => !!group && groupOf.get(otherId) === group;
        const members = [];
        const add = (memberId) => {
            if (!placed.has(memberId)) {
                placed.add(memberId);
                members.push(memberId);
                lowerIds.get(memberId).filter(isInGroup).forEach(add);
            }
        };
        const hasOuterLower = (memberId) => lowerIds.get(memberId).some((id) => !isInGroup(id));
        if (isLower) {
            add(id);
        }
        // a node with another one stacked out of the group comes last, to stay next to it
        (group || [])
            .filter((memberId) => !isInGroup(upperOf.get(memberId)))
            .sort((a, b) => hasOuterLower(a) - hasOuterLower(b) || ids.indexOf(a) - ids.indexOf(b))
            .forEach(add);
        [id, ...(group || [])].forEach(add);
        ordered.get(clusterOf.get(id)).push(...members);
        for (const memberId of members.toReversed()) {
            lowerIds
                .get(memberId)
                .filter((lowerId) => !isInGroup(lowerId))
                .forEach((lowerId) => pile(lowerId, true));
        }
    };
    ids.filter((id) => !upperOf.has(id) && !groupOf.has(id)).forEach((id) => pile(id));
    ids.filter((id) => !upperOf.has(id)).forEach((id) => pile(id));
    ids.forEach((id) => pile(id));
    return new Map(ids.map((id) => [id, ordered.get(clusterOf.get(id))]));
}

/**
 * @returns {Map<string[], number>} the rank of each cluster
 */
function rankClusters(clusterOf, links) {
    const clusters = [...new Set(clusterOf.values())];
    const successors = new Map(clusters.map((cluster) => [cluster, new Set()]));
    const predecessorCount = new Map(clusters.map((cluster) => [cluster, 0]));
    for (const { source, target } of links) {
        if (clusterOf.get(source) !== clusterOf.get(target)) {
            successors.get(clusterOf.get(source)).add(clusterOf.get(target));
        }
    }
    const ordered = [];
    const visiting = new Set();
    const visited = new Set();
    const visit = (cluster) => {
        visiting.add(cluster);
        for (const successor of [...successors.get(cluster)]) {
            if (visiting.has(successor)) {
                // this link closes a cycle: the ranks are computed without it
                successors.get(cluster).delete(successor);
            } else if (!visited.has(successor)) {
                visit(successor);
            }
        }
        visiting.delete(cluster);
        visited.add(cluster);
        ordered.unshift(cluster);
    };
    for (const cluster of clusters) {
        if (!visited.has(cluster)) {
            visit(cluster);
        }
    }
    const rankOf = new Map(clusters.map((cluster) => [cluster, 0]));
    for (const cluster of ordered) {
        for (const successor of successors.get(cluster)) {
            rankOf.set(successor, Math.max(rankOf.get(successor), rankOf.get(cluster) + 1));
            predecessorCount.set(successor, predecessorCount.get(successor) + 1);
        }
    }
    for (const cluster of ordered.toReversed()) {
        const ranks = [...successors.get(cluster)].map((successor) => rankOf.get(successor));
        if (ranks.length > predecessorCount.get(cluster)) {
            rankOf.set(cluster, Math.min(...ranks) - 1);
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
 * vertices of a cluster staying together.
 */
function sortLayer(layer, side) {
    setIndexes(layer);
    const keys = new Map();
    for (const vertex of layer) {
        const neighbors = side ? vertex[side] : [];
        const position = neighbors.length
            ? neighbors.reduce((sum, { vertex }) => sum + vertex.index, 0) / neighbors.length
            : vertex.index;
        const key = keys.get(vertex.cluster) || { position: 0, count: 0, first: vertex.index };
        key.position += position;
        key.count++;
        keys.set(vertex.cluster || vertex, key);
    }
    const getKey = (vertex) => keys.get(vertex.cluster || vertex);
    layer.sort((a, b) => {
        const keyA = getKey(a);
        const keyB = getKey(b);
        return (
            keyA.position / keyA.count - keyB.position / keyB.count ||
            keyA.first - keyB.first ||
            a.clusterIndex - b.clusterIndex ||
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
    let gap = config.nodeGap;
    if (!above.cluster || !below.cluster) {
        gap = config.laneGap;
    } else if (below.upper === above) {
        gap = config.stackGap;
    } else if (above.group && above.group === below.group) {
        gap = config.groupGap;
    }
    if (above.group !== below.group) {
        // room for the frame of the group above, and for the frame and header of the one below
        gap += (above.group ? config.groupPadding : 0) + (below.group ? config.groupHeader : 0);
    }
    return gap;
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
        let isTied = Boolean(vertex.cluster) && layer[index - 1]?.cluster === vertex.cluster;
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
