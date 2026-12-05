from odoo import fields, models


class StockFlowReport(models.AbstractModel):
    _inherit = 'stock.flow.report'

    def _get_seed_moves(self, records):
        if records._name == 'sale.order':
            return records.order_line.move_ids
        return super()._get_seed_moves(records)

    def _get_linked_moves(self, moves):
        orders = moves.sale_line_id.order_id
        return super()._get_linked_moves(moves) | orders.order_line.move_ids

    def _get_links(self, moves):
        links = super()._get_links(moves)
        for move in moves:
            order_line = move.sale_line_id
            next_moves = move.move_dest_ids.filtered(
                lambda dest_move: dest_move.sale_line_id == order_line
                and not dest_move.origin_returned_move_id
            )
            is_return = move.origin_returned_move_id and move.location_dest_id.usage != 'customer'
            if order_line and not next_moves and not is_return:
                links.append((move, order_line, 'order'))
        return links

    def _get_document(self, line):
        if line._name == 'sale.order.line':
            return line.order_id
        return super()._get_document(line)

    def _prepare_node(self, document):
        if document._name != 'sale.order':
            return super()._prepare_node(document)
        is_confirmed = document.state == 'sale' and document.delivery_status
        if is_confirmed:
            status = {
                'pending': 'waiting',
                'started': 'progress',
                'partial': 'progress',
                'full': 'done',
            }.get(document.delivery_status, 'cancel')
        else:
            status = 'cancel' if document.state == 'cancel' else 'draft'
        return {
            'name': document.name,
            'kind': 'demand',
            'icon': 'sell',
            'title': (
                self.env._("Sales Order") if document.state == 'sale' else self.env._("Quotation")
            ),
            'subtitle': document.partner_id.display_name,
            'state': self._get_selection_label(
                document, 'delivery_status' if is_confirmed else 'state'),
            'status': status,
            'date': fields.Datetime.to_string(document.commitment_date or document.date_order),
        }

    def _prepare_line(self, line):
        if line._name != 'sale.order.line':
            return super()._prepare_line(line)
        if line.qty_delivered >= line.product_uom_qty:
            status = 'done'
        else:
            status = 'progress' if line.qty_delivered else 'waiting'
        return {
            'name': line.product_id.display_name,
            'quantity': line.qty_delivered,
            'demand': line.product_uom_qty,
            'uom': line.product_uom_id.name,
            'status': status,
        }
