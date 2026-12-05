from unittest.mock import patch

from odoo import Command

from odoo.addons.stock.tests.common import TestStockCommon


class TestStockFlowReport(TestStockCommon):

    _test_user_groups = ('stock.group_stock_user',)

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.receipt = cls.PickingObj.create({
            'picking_type_id': cls.picking_type_in.id,
            'location_id': cls.supplier_location.id,
            'location_dest_id': cls.stock_location.id,
        })
        cls.receipt_move = cls.MoveObj.create({
            'product_id': cls.productA.id,
            'product_uom_qty': 5,
            'picking_id': cls.receipt.id,
            'location_id': cls.supplier_location.id,
            'location_dest_id': cls.stock_location.id,
        })
        cls.delivery = cls.PickingObj.create({
            'picking_type_id': cls.picking_type_out.id,
            'location_id': cls.stock_location.id,
            'location_dest_id': cls.customer_location.id,
        })
        cls.delivery_move = cls.MoveObj.create({
            'product_id': cls.productA.id,
            'product_uom_qty': 5,
            'picking_id': cls.delivery.id,
            'location_id': cls.stock_location.id,
            'location_dest_id': cls.customer_location.id,
            'procure_method': 'make_to_order',
            'move_orig_ids': [Command.link(cls.receipt_move.id)],
        })
        (cls.receipt | cls.delivery).action_confirm()

    def _get_flow(self, records):
        return self.env['stock.flow.report'].get_flow(records._name, records.ids)

    def _get_key(self, record):
        return f'{record._name},{record.id}'

    def test_chained_transfers(self):
        flow = self._get_flow(self.delivery)

        self.assertEqual(
            [(node['id'], node['kind'], node['status'], node['is_seed']) for node in flow['nodes']],
            [
                (self._get_key(self.delivery), 'outgoing', 'waiting', True),
                (self._get_key(self.receipt), 'incoming', 'ready', False),
            ],
        )
        self.assertEqual(flow['nodes'][0]['lines'], [{
            'id': self._get_key(self.delivery_move),
            'name': self.productA.display_name,
            'quantity': 0,
            'demand': 5,
            'uom': self.uom_unit.name,
            'status': 'waiting',
        }])
        self.assertEqual(flow['links'], [{
            'source': self._get_key(self.receipt_move),
            'target': self._get_key(self.delivery_move),
            'type': 'move',
        }])
        self.assertFalse(flow['truncated'])

    def test_backorder(self):
        self.receipt_move.write({'quantity': 2, 'picked': True})
        self.receipt.with_context(skip_backorder=True).button_validate()
        backorder = self.receipt.backorder_ids

        flow = self._get_flow(self.delivery)

        nodes = {node['id']: node for node in flow['nodes']}
        self.assertEqual(
            nodes[self._get_key(backorder)]['backorder_of'], self._get_key(self.receipt))
        self.assertFalse(nodes[self._get_key(self.receipt)]['backorder_of'])
        self.assertEqual(nodes[self._get_key(self.receipt)]['status'], 'done')
        self.assertEqual(
            sorted(link['source'] for link in flow['links']),
            sorted([self._get_key(self.receipt_move), self._get_key(backorder.move_ids)]),
        )

    def test_return(self):
        self.receipt_move.write({'quantity': 5, 'picked': True})
        self.receipt.button_validate()
        return_picking = self.receipt._create_return()

        flow = self._get_flow(self.receipt)

        nodes = {node['id']: node for node in flow['nodes']}
        self.assertEqual(nodes[self._get_key(return_picking)]['kind'], 'return')
        self.assertIn({
            'source': self._get_key(self.receipt_move),
            'target': self._get_key(return_picking.move_ids),
            'type': 'return',
        }, flow['links'])

    def test_batch(self):
        other_delivery = self.PickingObj.create({
            'picking_type_id': self.picking_type_out.id,
            'location_id': self.stock_location.id,
            'location_dest_id': self.customer_location.id,
        })
        self.MoveObj.create({
            'product_id': self.productB.id,
            'product_uom_qty': 1,
            'picking_id': other_delivery.id,
            'location_id': self.stock_location.id,
            'location_dest_id': self.customer_location.id,
        })
        other_delivery.action_confirm()
        batch = self.env['stock.picking.batch'].create({
            'picking_type_id': self.picking_type_out.id,
            'picking_ids': [Command.set((self.delivery | other_delivery).ids)],
        })

        flow = self._get_flow(self.delivery)

        self.assertEqual(flow['groups'], [{
            'id': self._get_key(batch),
            'res_model': 'stock.picking.batch',
            'res_id': batch.id,
            'name': batch.name,
            'title': "Batch",
            'icon': 'stacks',
            'state': "Draft",
            'status': 'draft',
            'node_ids': [self._get_key(self.delivery)],
            'other_count': 1,
            'is_seed': False,
        }])
        self.assertNotIn(self._get_key(other_delivery), [node['id'] for node in flow['nodes']])

        batch.is_wave = True
        flow = self._get_flow(batch)

        group, = flow['groups']
        self.assertEqual(group['title'], "Wave")
        self.assertEqual(
            group['node_ids'], [self._get_key(self.delivery), self._get_key(other_delivery)])
        self.assertEqual(group['other_count'], 0)
        self.assertTrue(group['is_seed'])
        self.assertEqual(
            [node['id'] for node in flow['nodes']],
            [self._get_key(picking) for picking in (self.delivery, other_delivery, self.receipt)],
        )

    def test_move_limit(self):
        with patch.object(self.registry['stock.flow.report'], '_MOVE_LIMIT', 1):
            flow = self._get_flow(self.delivery)

        self.assertTrue(flow['truncated'])
        self.assertEqual([node['id'] for node in flow['nodes']], [self._get_key(self.delivery)])
