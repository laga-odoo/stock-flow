{
    'name': "Stock Flow - Sales",
    'version': '1.0',
    'category': 'Supply Chain/Inventory',
    'summary': "Show sales orders as the demand of a stock flow",
    'depends': ['stock_flow', 'sale_stock'],
    'data': [
        'views/sale_order_views.xml',
    ],
    'auto_install': True,
    'license': 'LGPL-3',
}
