import {
    Component,
    computed,
    onMounted,
    onWillStart,
    signal,
    useListener,
    useProps,
    usePlugin,
} from "@odoo/owl";
import { _t } from "@web/core/l10n/translation";
import { ORM } from "@web/core/orm_plugin";
import { registry } from "@web/core/registry";
import { clamp } from "@web/core/utils/numbers";
import { Layout } from "@web/search/layout";
import { ActionPlugin, standardActionServiceProps } from "@web/webclient/actions/action_plugin";

import { buildFlowGraph, FLOW_NODE, getLineage } from "./stock_flow_graph";
import { computeFlowLayout, FLOW_LAYOUT, getFlowPath } from "./stock_flow_layout";
import { StockFlowNode } from "./stock_flow_node";

const MIN_SCALE = 0.25;
const MAX_SCALE = 1.5;
const FIT_MIN_SCALE = 0.3;
const FIT_PADDING = 40;
const DRAG_THRESHOLD = 4;
const ARROW_LENGTH = 7;

export class StockFlow extends Component {
    static template = "stock_flow.StockFlow";
    static components = { Layout, StockFlowNode };
    props = useProps(standardActionServiceProps);

    viewportRef = signal.ref();
    graph = signal(null);
    transform = signal({ x: 0, y: 0, scale: 1 });
    isDragging = signal(false);
    hoveredLineIds = signal(null);
    pinnedLineId = signal(null);

    layout = computed(() => {
        const { nodes, links, stacks, groups } = this.graph();
        return computeFlowLayout(
            nodes.map((node) => ({ id: node.id, height: node.height, anchor: FLOW_NODE.anchor })),
            links,
            { stacks, groups: groups.map((group) => group.nodeIds) }
        );
    });
    lineage = computed(() => {
        const lineIds = this.hoveredLineIds() || (this.pinnedLineId() && [this.pinnedLineId()]);
        return lineIds ? getLineage(this.graph(), lineIds) : null;
    });
    links = computed(() => {
        const lineage = this.lineage();
        const { routes } = this.layout();
        const links = this.graph().links.map((link, index) => {
            const end = routes[index].at(-1);
            const direction = routes[index].at(-2).x < end.x ? -1 : 1;
            return {
                ...link,
                path: getFlowPath(routes[index], ARROW_LENGTH),
                arrow: `M${end.x},${end.y}l${direction * ARROW_LENGTH},-4v8z`,
                isHighlighted: lineage
                    ? link.lineLinks.some(
                          ({ source, target }) => lineage.has(source) && lineage.has(target)
                      )
                    : false,
            };
        });
        // highlighted links are drawn last, above the other ones
        return links.sort((a, b) => a.isHighlighted - b.isHighlighted || (a.id < b.id ? -1 : 1));
    });
    backorderLinks = computed(() => {
        const { stackRoutes } = this.layout();
        return this.graph().stacks.map(([upperId, lowerId], index) => {
            const id = `${upperId}>${lowerId}`;
            const route = stackRoutes[index];
            const [from] = route;
            const to = route.at(-1);
            if (route.length === 2) {
                return {
                    id,
                    path: `M${from.x},${from.y}V${to.y - ARROW_LENGTH}`,
                    arrow: `M${to.x},${to.y}l-4,${-ARROW_LENGTH}h8z`,
                    label: { x: from.x + 12, y: (from.y + to.y) / 2 },
                };
            }
            // the backorder is not right below: the link goes around the nodes between them
            const [, corner] = route;
            return {
                id,
                path: `M${from.x},${from.y}H${corner.x}V${to.y}H${to.x - ARROW_LENGTH}`,
                arrow: `M${to.x},${to.y}l${-ARROW_LENGTH},-4v8z`,
            };
        });
    });
    groups = computed(() => {
        const lineage = this.lineage();
        const { groupFrames } = this.layout();
        return this.graph().groups.map((group, index) => {
            const { x, y, width, height } = groupFrames[index];
            return {
                ...group,
                style: `left: ${x}px; top: ${y}px; width: ${width}px; height: ${height}px;`,
                isDimmed: lineage ? !group.lineIds.some((lineId) => lineage.has(lineId)) : false,
            };
        });
    });

    setup() {
        this.orm = usePlugin(ORM);
        this.action = usePlugin(ActionPlugin);
        this.nodeWidth = FLOW_LAYOUT.nodeWidth;
        this.dragStart = null;

        onWillStart(async () => {
            const { context, res_model } = this.props.action;
            this.data = await this.orm.call("stock.flow.report", "get_flow", [
                context.active_model || res_model,
                context.active_ids || [context.active_id],
            ]);
            this.graph.set(buildFlowGraph(this.data));
        });
        onMounted(() => this.fit());
        useListener(this.viewportRef, "wheel", (ev) => this.onWheel(ev), { passive: false });
    }

    stageStyle() {
        const { x, y, scale } = this.transform();
        const { width, height } = this.layout();
        const transform = `translate(${x}px, ${y}px) scale(${scale})`;
        return `width: ${width}px; height: ${height}px; transform: ${transform};`;
    }

    gridStyle() {
        const { x, y, scale } = this.transform();
        const size = 24 * scale;
        return `background-position: ${x}px ${y}px; background-size: ${size}px ${size}px;`;
    }

    /**
     * Show the whole flow when it stays readable, else the documents it was opened from.
     */
    fit() {
        const viewport = this.viewportRef();
        if (!viewport || !this.graph().nodes.length) {
            return;
        }
        const { width, height, positions } = this.layout();
        const { clientWidth, clientHeight } = viewport;
        const scale = clamp(
            Math.min(
                (clientWidth - 2 * FIT_PADDING) / width,
                (clientHeight - 2 * FIT_PADDING) / height
            ),
            FIT_MIN_SCALE,
            1
        );
        const seed = this.graph().nodes.find((node) => node.is_seed) || this.graph().nodes[0];
        const center = {
            x: positions.get(seed.id).x + this.nodeWidth / 2,
            y: positions.get(seed.id).y + seed.height / 2,
        };
        const place = (viewportSize, size, focus) =>
            size * scale <= viewportSize - 2 * FIT_PADDING
                ? (viewportSize - size * scale) / 2
                : clamp(
                      viewportSize / 2 - focus * scale,
                      viewportSize - FIT_PADDING - size * scale,
                      FIT_PADDING
                  );
        this.transform.set({
            x: place(clientWidth, width, center.x),
            y: place(clientHeight, height, center.y),
            scale,
        });
    }

    /**
     * @param {number} factor
     * @param {{x: number, y: number}} [origin] point of the viewport that stays in place
     */
    zoom(factor, origin) {
        const viewport = this.viewportRef();
        origin ||= { x: viewport.clientWidth / 2, y: viewport.clientHeight / 2 };
        const { x, y, scale } = this.transform();
        const newScale = clamp(scale * factor, MIN_SCALE, MAX_SCALE);
        const ratio = newScale / scale;
        this.transform.set({
            x: origin.x - (origin.x - x) * ratio,
            y: origin.y - (origin.y - y) * ratio,
            scale: newScale,
        });
    }

    onWheel(ev) {
        ev.preventDefault();
        const { left, top } = this.viewportRef().getBoundingClientRect();
        this.zoom(Math.exp(-ev.deltaY * 0.0015), { x: ev.clientX - left, y: ev.clientY - top });
    }

    onPointerDown(ev) {
        if (ev.button === 0 && !ev.target.closest("a, button")) {
            const { x, y } = this.transform();
            this.dragStart = { x, y, clientX: ev.clientX, clientY: ev.clientY };
        }
    }

    onPointerMove(ev) {
        if (!this.dragStart) {
            return;
        }
        if (!(ev.buttons & 1)) {
            // the button was released out of the viewport before the drag captured the pointer
            this.onPointerUp();
            return;
        }
        const deltaX = ev.clientX - this.dragStart.clientX;
        const deltaY = ev.clientY - this.dragStart.clientY;
        if (!this.isDragging() && Math.hypot(deltaX, deltaY) < DRAG_THRESHOLD) {
            return;
        }
        if (!this.isDragging()) {
            this.isDragging.set(true);
            this.hoveredLineIds.set(null);
            // the click ending the drag then goes to the viewport, not to what is under the pointer
            this.viewportRef().setPointerCapture(ev.pointerId);
        }
        this.transform.set({
            ...this.transform(),
            x: this.dragStart.x + deltaX,
            y: this.dragStart.y + deltaY,
        });
    }

    onPointerUp() {
        this.dragStart = null;
        this.isDragging.set(false);
    }

    onViewportClick(ev) {
        if (!ev.target.closest(".o_stock_flow_node, a, button")) {
            this.pinnedLineId.set(null);
        }
    }

    onHover(lineIds) {
        if (!this.isDragging()) {
            this.hoveredLineIds.set(lineIds || null);
        }
    }

    onPin(lineId) {
        this.pinnedLineId.set(this.pinnedLineId() === lineId ? null : lineId);
    }

    openDocument(node) {
        return this.action.doAction({
            type: "ir.actions.act_window",
            res_model: node.res_model,
            res_id: node.res_id,
            views: [[false, "form"]],
        });
    }

    otherDocumentsLabel(group) {
        return _t("%(count)s more", { count: group.other_count });
    }

    otherDocumentsTitle(group) {
        return _t("%(count)s of its transfers are not part of this flow", {
            count: group.other_count,
        });
    }

    truncatedMessage() {
        return _t(
            "This flow is too large to be shown entirely: only the closest transfers are displayed."
        );
    }
}

registry.category("actions").add("stock_flow", StockFlow);
