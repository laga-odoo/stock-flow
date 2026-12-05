from odoo.addons.mrp.tests.common import TestMrpCommon


class TestStockFlowReport(TestMrpCommon):

    def test_manufacturing_order_flow(self):
        production = self.generate_mo(qty_final=2)[0]
        finished_move = production.move_finished_ids
        component_moves = production.move_raw_ids

        flow = self.env['stock.flow.report'].get_flow('mrp.production', production.ids)

        self.assertEqual(len(flow['nodes']), 1)
        node = flow['nodes'][0]
        self.assertEqual(node['id'], f'mrp.production,{production.id}')
        self.assertEqual(node['kind'], 'transform')
        self.assertTrue(node['is_seed'])
        self.assertEqual(
            [(line['id'], line['section']) for line in node['lines']],
            [
                *((f'stock.move,{move.id}', "Components") for move in component_moves),
                (f'stock.move,{finished_move.id}', "Products"),
            ],
        )
        self.assertEqual(flow['links'], [
            {
                'source': f'stock.move,{move.id}',
                'target': f'stock.move,{finished_move.id}',
                'type': 'production',
            } for move in component_moves
        ])
