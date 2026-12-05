{
    'name': "Stock Flow - Purchase",
    'version': '1.0',
    'category': 'Supply Chain/Inventory',
    'summary': "Show purchase orders as the supply of a stock flow",
    'depends': ['stock_flow', 'purchase_stock'],
    'data': [
        'views/purchase_order_views.xml',
    ],
    'auto_install': True,
    'license': 'LGPL-3',
}
