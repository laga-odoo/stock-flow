from odoo import fields, models


class StockFlowReport(models.AbstractModel):
    _inherit = 'stock.flow.report'

    def _get_seed_moves(self, records):
        if records._name == 'purchase.order':
            return records.order_line.move_ids | records.order_line.move_dest_ids
        return super()._get_seed_moves(records)

    def _get_linked_moves(self, moves):
        order_lines = (moves.purchase_line_id | moves.created_purchase_line_ids).order_id.order_line
        return super()._get_linked_moves(moves) | order_lines.move_ids | order_lines.move_dest_ids

    def _get_links(self, moves):
        links = super()._get_links(moves)
        for move in moves:
            order_line = move.purchase_line_id
            is_first_step = order_line not in move.move_orig_ids.purchase_line_id
            if order_line and is_first_step and not move.origin_returned_move_id:
                links.append((order_line, move, 'order'))
            links += [
                (order_line, move, 'order')
                for order_line in move.created_purchase_line_ids
                if not order_line.move_ids
            ]
        return links

    def _get_document(self, line):
        if line._name == 'purchase.order.line':
            return line.order_id
        return super()._get_document(line)

    def _prepare_node(self, document):
        if document._name != 'purchase.order':
            return super()._prepare_node(document)
        is_confirmed = document.state == 'purchase' and document.receipt_status
        if is_confirmed:
            status = {'partial': 'progress', 'full': 'done'}.get(document.receipt_status, 'waiting')
        else:
            status = 'cancel' if document.state == 'cancel' else 'draft'
        return {
            'name': document.name,
            'kind': 'supply',
            'icon': 'shopping_cart',
            'title': (
                self.env._("Purchase Order") if document.state == 'purchase'
                else self.env._("Request for Quotation")
            ),
            'subtitle': document.partner_id.display_name,
            'state': self._get_selection_label(
                document, 'receipt_status' if is_confirmed else 'state'),
            'status': status,
            'date': fields.Datetime.to_string(document.date_planned or document.date_order),
        }

    def _prepare_line(self, line):
        if line._name != 'purchase.order.line':
            return super()._prepare_line(line)
        if line.qty_received >= line.product_qty:
            status = 'done'
        else:
            status = 'progress' if line.qty_received else 'waiting'
        return {
            'name': line.product_id.display_name,
            'quantity': line.qty_received,
            'demand': line.product_qty,
            'uom': line.uom_id.name,
            'status': status,
        }
