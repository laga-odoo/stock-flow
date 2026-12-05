from odoo import Command

from odoo.addons.sale_stock.tests.common import TestSaleStockCommon


class TestStockFlowReport(TestSaleStockCommon):

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.storable_product = cls.env['product.product'].create({
            'name': "Storable product",
            'is_storable': True,
        })
        cls.order = cls.env['sale.order'].create({
            'partner_id': cls.partner.id,
            'order_line': [Command.create({
                'product_id': cls.storable_product.id,
                'product_uom_qty': 3,
            })],
        })
        cls.order.action_confirm()

    def test_sales_order_flow(self):
        delivery_move = self.order.picking_ids.move_ids

        flow = self.env['stock.flow.report'].get_flow('sale.order', self.order.ids)

        nodes = {node['id']: node for node in flow['nodes']}
        order_node = nodes[f'sale.order,{self.order.id}']
        self.assertTrue(order_node['is_seed'])
        self.assertEqual(order_node['kind'], 'demand')
        self.assertEqual(order_node['status'], 'waiting')
        self.assertEqual(order_node['lines'], [{
            'id': f'sale.order.line,{self.order.order_line.id}',
            'name': self.storable_product.display_name,
            'quantity': 0,
            'demand': 3,
            'uom': self.storable_product.uom_id.name,
            'status': 'waiting',
        }])
        self.assertIn(f'stock.picking,{self.order.picking_ids.id}', nodes)
        self.assertEqual(flow['links'], [{
            'source': f'stock.move,{delivery_move.id}',
            'target': f'sale.order.line,{self.order.order_line.id}',
            'type': 'order',
        }])

    def test_flow_from_delivery_reaches_sales_order(self):
        delivery = self.order.picking_ids
        delivery.move_ids.write({'quantity': 3, 'picked': True})
        delivery.button_validate()

        flow = self.env['stock.flow.report'].get_flow('stock.picking', delivery.ids)

        nodes = {node['id']: node for node in flow['nodes']}
        self.assertEqual(nodes[f'sale.order,{self.order.id}']['status'], 'done')
        self.assertFalse(nodes[f'sale.order,{self.order.id}']['is_seed'])
        self.assertTrue(nodes[f'stock.picking,{delivery.id}']['is_seed'])
