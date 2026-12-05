from odoo.addons.purchase_stock.tests.common import PurchaseTestCommon


class TestStockFlowReport(PurchaseTestCommon):

    def test_purchase_order_flow(self):
        order = self._create_purchase(self.product_avco, quantity=4)
        receipt_move = order.picking_ids.move_ids

        flow = self.env['stock.flow.report'].get_flow('purchase.order', order.ids)

        nodes = {node['id']: node for node in flow['nodes']}
        order_node = nodes[f'purchase.order,{order.id}']
        self.assertTrue(order_node['is_seed'])
        self.assertEqual(order_node['kind'], 'supply')
        self.assertEqual(order_node['status'], 'waiting')
        self.assertEqual(order_node['lines'][0]['demand'], 4)
        self.assertIn(f'stock.picking,{order.picking_ids.id}', nodes)
        self.assertEqual(flow['links'], [{
            'source': f'purchase.order.line,{order.order_line.id}',
            'target': f'stock.move,{receipt_move.id}',
            'type': 'order',
        }])

    def test_received_purchase_order(self):
        order = self._create_purchase(self.product_avco, quantity=4)
        self._receive(order, quantity=4)

        flow = self.env['stock.flow.report'].get_flow('stock.picking', order.picking_ids.ids)

        nodes = {node['id']: node for node in flow['nodes']}
        self.assertEqual(nodes[f'purchase.order,{order.id}']['status'], 'done')
        self.assertEqual(nodes[f'purchase.order,{order.id}']['lines'][0]['quantity'], 4)
