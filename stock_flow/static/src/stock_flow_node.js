import { Component, t, useProps } from "@odoo/owl";
import { deserializeDateTime } from "@web/core/l10n/dates";
import { _t } from "@web/core/l10n/translation";
import { formatFloat } from "@web/core/utils/numbers";

const { DateTime } = luxon;

export class StockFlowNode extends Component {
    static template = "stock_flow.StockFlowNode";
    props = useProps({
        node: t.object(),
        position: t.object({ x: t.number(), y: t.number() }),
        width: t.number(),
        precision: t.number(),
        lineage: t.instanceOf(Set).optional(),
        pinnedLineId: t.string().optional(),
        onOpen: t.function(),
        onHover: t.function(),
        onPin: t.function(),
    });

    isInLineage() {
        return this.props.node.lines.some((line) => this.props.lineage.has(line.id));
    }

    lineIds() {
        return this.props.node.lines.map((line) => line.id);
    }

    formattedDate() {
        const date = deserializeDateTime(this.props.node.date);
        const isThisYear = date.year === DateTime.local().year;
        return date.toLocaleString({
            day: "numeric",
            month: "short",
            year: isThisYear ? undefined : "numeric",
        });
    }

    hiddenLinesLabel(row) {
        return _t("%(count)s more", { count: row.hiddenCount });
    }

    formattedQuantity(line) {
        const format = (quantity) =>
            formatFloat(quantity, { digits: [0, this.props.precision], trailingZeros: false });
        if (line.status === "done" && line.quantity === line.demand) {
            return format(line.quantity);
        }
        return `${format(line.quantity)} / ${format(line.demand)}`;
    }
}
