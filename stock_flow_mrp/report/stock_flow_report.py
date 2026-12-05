from odoo import fields, models


class StockFlowReport(models.AbstractModel):
    _inherit = 'stock.flow.report'

    def _get_seed_moves(self, records):
        if records._name == 'mrp.production':
            return records.move_raw_ids | records.move_finished_ids
        return super()._get_seed_moves(records)

    def _get_linked_moves(self, moves):
        productions = moves.production_id | moves.raw_material_production_id
        productions |= productions.production_group_id.production_ids
        return (
            super()._get_linked_moves(moves)
            | productions.move_raw_ids | productions.move_finished_ids
        )

    def _get_links(self, moves):
        links = super()._get_links(moves)
        for production in moves.raw_material_production_id:
            links += [
                (component_move, finished_move, 'production')
                for component_move in production.move_raw_ids & moves
                for finished_move in production.move_finished_ids & moves
            ]
        return links

    def _get_document(self, line):
        document = super()._get_document(line)
        if document._name == 'stock.move':
            return document.production_id or document.raw_material_production_id or document
        return document

    def _get_line_order(self, line):
        is_finished_move = line._name == 'stock.move' and bool(line.production_id)
        return (is_finished_move, *super()._get_line_order(line))

    def _prepare_node(self, document):
        if document._name != 'mrp.production':
            return super()._prepare_node(document)
        if document.state == 'confirmed':
            status = 'ready' if document.reservation_state == 'assigned' else 'waiting'
        else:
            status = 'progress' if document.state == 'to_close' else document.state
        previous_backorders = document.production_group_id.production_ids.filtered(
            lambda production: production.backorder_sequence < document.backorder_sequence
        ).sorted('backorder_sequence')
        return {
            'name': document.name,
            'kind': 'transform',
            'icon': 'factory',
            'title': document.picking_type_id.name,
            'subtitle': document.product_id.display_name,
            'state': self._get_selection_label(document, 'state'),
            'status': status,
            'date': fields.Datetime.to_string(
                document.date_finished if document.state == 'done' else document.date_start),
            'backorder_of': previous_backorders and self._get_key(previous_backorders[-1]),
        }

    def _prepare_line(self, line):
        values = super()._prepare_line(line)
        if line._name == 'stock.move' and line.raw_material_production_id:
            values['section'] = self.env._("Components")
        elif line._name == 'stock.move' and line.production_id:
            values['section'] = self.env._("Products")
        return values
