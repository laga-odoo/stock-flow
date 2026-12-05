from odoo import api, fields, models


class StockFlowReport(models.AbstractModel):
    _name = 'stock.flow.report'
    _description = "Stock Flow Report"

    _MOVE_LIMIT = 400

    @api.model
    def get_flow(self, res_model, res_ids):
        """ Return the graph of the documents that stock moves chain together around the given
        records.

        A node is a document (a transfer, an order) holding lines (its stock moves, its order
        lines). A link joins two lines, the stock flowing from its source to its target. A group
        gathers documents that are handled together, as the transfers of a batch.

        :param str res_model: model of the documents to start from
        :param list[int] res_ids: ids of those documents
        :rtype: dict
        """
        records = self.env[res_model].browse(res_ids).exists()
        records.check_access('read')
        moves, truncated = self._collect_moves(self._get_seed_moves(records))
        links = self._get_links(moves)

        lines_by_document = {}
        for line in [*moves, *(line for link in links for line in link[:2])]:
            lines_by_document.setdefault(self._get_document(line), {})[self._get_key(line)] = line
        seed_keys = {self._get_key(record) for record in records}
        nodes = []
        for document, lines in lines_by_document.items():
            lines = dict(sorted(lines.items(), key=lambda item: self._get_line_order(item[1])))
            nodes.append({
                **self._prepare_node(document),
                'id': self._get_key(document),
                'res_model': document._name,
                'res_id': document.id,
                'is_seed': not seed_keys.isdisjoint([self._get_key(document), *lines]),
                'lines': [{**self._prepare_line(line), 'id': key} for key, line in lines.items()],
            })
        node_ids = {node['id'] for node in nodes}
        for node in nodes:
            if node.get('backorder_of') not in node_ids:
                node['backorder_of'] = False
        groups = self._get_groups(list(lines_by_document))
        for group in groups:
            group['is_seed'] = group['id'] in seed_keys
        return {
            'nodes': nodes,
            'groups': groups,
            'links': [{
                'source': self._get_key(source),
                'target': self._get_key(target),
                'type': link_type,
            } for source, target, link_type in links],
            'truncated': truncated,
            'precision': self.env['decimal.precision'].precision_get('Product Unit'),
        }

    def _get_key(self, record):
        """ Return the identifier of a document or of a line in the flow. """
        return f'{record._name},{record.id}'

    def _get_seed_moves(self, records):
        """ Return the stock moves of the documents the flow is opened from. """
        if records._name == 'stock.move':
            return records
        if records._name == 'stock.picking':
            return records.move_ids
        if records._name == 'stock.picking.batch':
            return records.picking_ids.move_ids
        return self.env['stock.move']

    def _collect_moves(self, seed_moves):
        """ Return the moves reached from ``seed_moves``, nearest first, and whether the limit
        cut the traversal short. """
        moves = self.env['stock.move']
        frontier = seed_moves._filtered_access('read')
        while frontier:
            room = self._MOVE_LIMIT - len(moves)
            if len(frontier) > room:
                return moves | frontier[:room], True
            moves |= frontier
            frontier = (self._get_linked_moves(frontier) - moves)._filtered_access('read')
        return moves, False

    def _get_linked_moves(self, moves):
        """ Return the moves one step away from ``moves``: chained to them, or sharing one of
        their documents. """
        pickings = moves.picking_id
        pickings |= pickings.backorder_id | pickings.backorder_ids
        return (
            moves.move_orig_ids | moves.move_dest_ids
            | moves.origin_returned_move_id | moves.returned_move_ids
            | pickings.move_ids
        )

    def _get_links(self, moves):
        """ Return the links between the lines of the flow, as ``(source, target, type)``
        tuples where the stock goes from ``source`` to ``target``. """
        move_ids = set(moves.ids)
        links = []
        for move in moves:
            for dest_move in move.move_dest_ids:
                if dest_move.id in move_ids:
                    is_return = dest_move.origin_returned_move_id == move
                    links.append((move, dest_move, 'return' if is_return else 'move'))
            returned_move = move.origin_returned_move_id
            if returned_move.id in move_ids and returned_move not in move.move_orig_ids:
                links.append((returned_move, move, 'return'))
        return links

    def _get_document(self, line):
        """ Return the record whose node holds ``line``. """
        return line.picking_id or line

    def _get_groups(self, documents):
        """ Return the values of the groups of ``documents`` handled together: the keys of
        their documents in ``node_ids``, the number of their documents that are out of the flow
        in ``other_count``, and their ``name``, ``title``, ``icon``, ``state`` and ``status`` (see
        ``_prepare_node``). A document is in one group at most.

        :param list[models.Model] documents: the documents of the nodes
        :rtype: list[dict]
        """
        pickings = self.env['stock.picking'].browse(
            document.id for document in documents if document._name == 'stock.picking')
        return [{
            'id': self._get_key(batch),
            'res_model': batch._name,
            'res_id': batch.id,
            'name': batch.name,
            'title': self.env._("Wave") if batch.is_wave else self.env._("Batch"),
            'icon': 'stacks',
            'state': self._get_selection_label(batch, 'state'),
            'status': 'progress' if batch.state == 'in_progress' else batch.state,
            'node_ids': [self._get_key(picking) for picking in batch_pickings],
            'other_count': len(batch.picking_ids - batch_pickings),
        } for batch, batch_pickings in pickings.grouped('batch_id').items() if batch]

    def _get_line_order(self, line):
        """ Return the key that sorts the lines of a node. """
        return (line.sequence, line.id)

    def _prepare_node(self, document):
        """ Return the values of the node of ``document``:

        - ``name``, ``title`` and ``subtitle``: its heading;
        - ``icon``: the name of a Material Symbols icon;
        - ``kind``: what it is to the flow, which gives its color, among ``supply``,
          ``incoming``, ``internal``, ``transform``, ``outgoing``, ``demand`` and ``return``;
        - ``state``: the label of its state, and ``status``: how far it is, among ``draft``,
          ``waiting``, ``ready``, ``progress``, ``done`` and ``cancel``;
        - ``date``, ``source``, ``destination``: optional details;
        - ``backorder_of``: the key of the document it is the backorder of, if any.
        """
        if document._name == 'stock.picking':
            return self._prepare_picking_node(document)
        return self._prepare_move_node(document)

    def _prepare_picking_node(self, picking):
        picking_type = picking.picking_type_id
        if picking.return_id:
            kind, icon = 'return', 'undo'
        elif picking_type.code == 'incoming':
            kind, icon = 'incoming', 'vertical_align_bottom'
        elif picking_type.code == 'outgoing' or picking.location_dest_id.usage == 'customer':
            kind, icon = 'outgoing', 'local_shipping'
        else:
            kind, icon = 'internal', 'swap_horiz'
        return {
            'name': picking.name,
            'kind': kind,
            'icon': icon,
            'title': picking_type.name,
            'subtitle': picking.partner_id.display_name or '',
            'state': self._get_selection_label(picking, 'state'),
            'status': self._get_move_status(picking.state),
            'date': fields.Datetime.to_string(
                picking.date_done if picking.state == 'done' else picking.scheduled_date),
            'source': picking.location_id.display_name,
            'destination': picking.location_dest_id.display_name,
            'backorder_of': picking.backorder_id and self._get_key(picking.backorder_id),
        }

    def _prepare_move_node(self, move):
        return {
            'name': move.reference or move.product_id.display_name,
            'kind': 'internal',
            'icon': 'swap_horiz',
            'title': move.picking_type_id.name or self.env._("Stock Move"),
            'subtitle': move.partner_id.display_name or '',
            'state': self._get_selection_label(move, 'state'),
            'status': self._get_move_status(move.state),
            'date': fields.Datetime.to_string(move.date),
            'source': move.location_id.display_name,
            'destination': move.location_dest_id.display_name,
        }

    def _prepare_line(self, line):
        """ Return the values of ``line``: its ``name``, its ``quantity`` out of its ``demand``
        in ``uom``, its ``status`` (see ``_prepare_node``) and optionally the ``section`` of the
        node it is listed under. """
        return {
            'name': line.product_id.display_name,
            'quantity': line.quantity,
            'demand': line.product_uom_qty,
            'uom': line.uom_id.name,
            'status': self._get_move_status(line.state),
        }

    def _get_move_status(self, state):
        return {
            'confirmed': 'waiting',
            'partially_available': 'progress',
            'assigned': 'ready',
        }.get(state, state)

    def _get_selection_label(self, record, field_name):
        selection = dict(record._fields[field_name]._description_selection(self.env))
        return selection.get(record[field_name], '')
