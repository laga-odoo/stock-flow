{
    'name': "Stock Flow",
    'version': '1.0',
    'category': 'Supply Chain/Inventory',
    'summary': "Map the transfers that stock moves chain together",
    'description': """
Draw the chain of stock moves around a transfer as a graph, read from left to
right: one node per transfer, one link per chained move, backorders and returns
included.
""",
    'depends': ['stock'],
    'data': [
        'views/stock_picking_views.xml',
        'views/stock_picking_batch_views.xml',
    ],
    'assets': {
        'web.assets_backend': [
            'stock_flow/static/src/**/*',
        ],
        'web.assets_unit_tests': [
            'stock_flow/static/tests/**/*',
        ],
    },
    'license': 'LGPL-3',
}
