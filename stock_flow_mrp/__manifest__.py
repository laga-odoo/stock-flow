{
    'name': "Stock Flow - Manufacturing",
    'version': '1.0',
    'category': 'Supply Chain/Inventory',
    'summary': "Show manufacturing orders in a stock flow",
    'depends': ['stock_flow', 'mrp'],
    'data': [
        'views/mrp_production_views.xml',
    ],
    'auto_install': True,
    'license': 'LGPL-3',
}
