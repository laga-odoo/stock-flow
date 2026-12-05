# Stock Flow

Odoo chains stock moves (`move_orig_ids`, `move_dest_ids`) but never draws the chain. These
modules add a **Flow** button on transfers and orders that opens it as a graph, supply on the
left, demand on the right.

![Flow of a sales order: purchases, receipts, manufacturing, pick, pack and delivery](docs/flow.png)

Hovering a line highlights where its stock comes from and where it goes.

![Chain of one sales order line](docs/flow_lineage.png)

The transfers of a batch or a wave are framed together. Opened from the batch, the flow shows
every order it merges.

![Flow of a wave: three orders picked together, two of them shipped in a batch](docs/flow_wave.png)

## Modules

| Module | With | Adds |
| --- | --- | --- |
| `stock_flow` | `stock` | the view, with transfers, backorders, returns, batches and waves |
| `stock_flow_sale` | `sale_stock` | sales orders, as the demand |
| `stock_flow_purchase` | `purchase_stock` | purchase orders, as the supply |
| `stock_flow_mrp` | `mrp` | manufacturing orders, components in, products out |

Add the repository to the addons path and install `stock_flow`: the other three install
themselves when their app is there. Written for Odoo master (20.2 alpha, Owl 3).

## Extend

The server builds the whole graph in the abstract model `stock.flow.report`; the client only
lays it out. Showing another document means overriding its hooks, which is all the three
bridge modules do:

| Hook | Returns |
| --- | --- |
| `_get_seed_moves(records)` | the moves of the documents the flow is opened from |
| `_get_linked_moves(moves)` | the moves one step further |
| `_get_links(moves)` | the links, as `(source, target, type)` between lines |
| `_get_document(line)` | the record whose node holds a line |
| `_get_groups(documents)` | the documents handled together, as a batch |
| `_prepare_node(document)` | the name, icon, color and status of a node |
| `_prepare_line(line)` | the name, quantities and status of a line |

The button is a client action with the tag `stock_flow` and the model of the document as
`res_model`: see `stock_flow_sale/views/sale_order_views.xml`.

## Test

```sh
odoo-bin -d <db> -i stock_flow,sale_stock,purchase_stock,mrp \
    --test-tags /stock_flow,/stock_flow_sale,/stock_flow_purchase,/stock_flow_mrp
```

The layout has Hoot tests: `/web/tests?filter=stock_flow`.
