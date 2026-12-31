//! Experiment: answers tla-ts's `ts.TypeChecker` calls over flat integers, so a foreign caller can ask them.

use super::*;
use crate::hir::ParamId;
use crate::types::EnumValue;

#[derive(Default)]
pub struct TlaState {
    nodes: Vec<NodeRef>,
    node_ids: FxHashMap<NodeRef, u32>,
    /// The nodes of a file by start and kind, outermost first.
    by_start: FxHashMap<FileId, FxHashMap<(u32, u16), SmallVec<[Node; 2]>>>,
    /// The byte offset of every UTF-16 unit, for a file that isn't ASCII.
    offsets: FxHashMap<FileId, Option<Vec<u32>>>,
}

pub struct TlaOut {
    pub words: Vec<u32>,
    pub bytes: Vec<u8>,
}

pub const NONE: i64 = -1;

impl TlaState {
    fn node_id(&mut self, node: NodeRef) -> u32 {
        let (nodes, ids) = (&mut self.nodes, &mut self.node_ids);
        *ids.entry(node).or_insert_with(|| {
            nodes.push(node);
            nodes.len() as u32 - 1
        })
    }
}

fn some(id: Option<u32>) -> i64 {
    id.map_or(NONE, i64::from)
}

impl<'c, 'p, 's> Services<'c, 'p, 's> {
    fn tla_offsets<'t>(&self, state: &'t mut TlaState, file: FileId) -> Option<&'t Vec<u32>> {
        let hir = self.c.hir(file);
        state
            .offsets
            .entry(file)
            .or_insert_with(|| {
                let text: &[u8] = &hir.text;
                (!text.is_ascii()).then(|| {
                    let mut units = Vec::with_capacity(text.len() + 1);
                    for (at, character) in String::from_utf8_lossy(text).char_indices() {
                        for _ in 0..character.len_utf16() {
                            units.push(at as u32);
                        }
                    }
                    units.push(text.len() as u32);
                    units
                })
            })
            .as_ref()
    }

    fn tla_index(&mut self, state: &mut TlaState, file: FileId) {
        if state.by_start.contains_key(&file) {
            return;
        }
        let hir = self.c.hir(file);
        let mut index: FxHashMap<(u32, u16), SmallVec<[Node; 2]>> = FxHashMap::default();
        let mut work = vec![Node::FILE];
        while let Some(node) = work.pop() {
            index
                .entry((if node == Node::FILE { 0 } else { hir.start(node) }, hir.kind(node) as u16))
                .or_default()
                .push(node);
            let mut children: SmallVec<[Node; 8]> = SmallVec::new();
            hir.for_each_child(node, &mut |child| {
                children.push(child);
                false
            });
            work.extend(children.iter().rev().filter(|it| it.is_some()));
        }
        state.by_start.insert(file, index);
    }

    fn tla_find(&mut self, state: &mut TlaState, file: u32, start: u32, end: u32, kind: u32) -> i64 {
        let file = FileId(file);
        if !self.has_file(file) {
            return NONE;
        }
        let (start, end) = match self.tla_offsets(state, file) {
            Some(units) => (
                units.get(start as usize).copied().unwrap_or(u32::MAX),
                units.get(end as usize).copied().unwrap_or(u32::MAX),
            ),
            None => (start, end),
        };
        self.tla_index(state, file);
        let Some(found) = state.by_start[&file].get(&(start, kind as u16)).cloned() else {
            return NONE;
        };
        let has_text = !self.c.hir(file).text.is_empty();
        let node = match found.len() {
            1 => Some(found[0]),
            _ if has_text => found
                .iter()
                .copied()
                .find(|&it| self.c.end_of_node(file, it) == end)
                .or(None),
            _ => Some(found[0]),
        };
        some(node.map(|node| state.node_id(NodeRef { file, node })))
    }

    /// Returns a number, `NONE`, or the length of the list or text in `out`.
    pub fn tla_query(
        &mut self,
        state: &mut TlaState,
        op: u32,
        [a, b, c, d]: [u32; 4],
        text: &[u8],
        out: &mut TlaOut,
    ) -> i64 {
        out.words.clear();
        out.bytes.clear();
        let node = |state: &TlaState, id: u32| state.nodes.get(id as usize).copied();
        macro_rules! node {
            ($id:expr) => {
                match node(state, $id) {
                    Some(node) => node,
                    None => return NONE,
                }
            };
        }
        macro_rules! types {
            ($types:expr) => {{
                out.words.extend($types.iter().map(|it| it.0));
                out.words.len() as i64
            }};
        }
        macro_rules! text {
            ($text:expr) => {{
                out.bytes.extend_from_slice($text);
                out.bytes.len() as i64
            }};
        }
        let (ty, symbol, signature) = (TypeId(a), SymbolRef(a), SigId(a));
        match op {
            0 => match Kind::ALL.get(a as usize) {
                Some(kind) => text!(format!("{kind:?}").as_bytes()),
                None => NONE,
            },
            1 => self.tla_find(state, a, b, c, d),
            2 => {
                let node = node!(a);
                let hir = self.c.hir(node.file);
                let has_text = !hir.text.is_empty();
                let start = if node.node == Node::FILE { 0 } else { hir.start(node.node) };
                let end = if has_text { self.c.end_of_node(node.file, node.node) } else { 0 };
                let kind = hir.kind(node.node) as u32;
                let unit = |at: u32, units: Option<&Vec<u32>>| match units {
                    Some(units) => units.partition_point(|&it| it < at) as u32,
                    None => at,
                };
                let units = self.tla_offsets(state, node.file);
                out.words.extend([node.file.0, unit(start, units), unit(end, units), kind]);
                4
            }
            3 => match self.has_file(FileId(a)) {
                true => {
                    let name = self.file_info(FileId(a)).file_name;
                    text!(name)
                }
                false => NONE,
            },
            10 => i64::from(self.type_at_location(node!(a)).0),
            11 => some(self.symbol_at_location(node!(a)).map(|it| it.0)),
            12 => i64::from(self.type_from_type_node(node!(a)).0),
            13 => some(self.contextual_type(node!(a)).map(|it| it.0)),
            14 => some(self.signature_from_declaration(node!(a)).map(|it| it.0)),
            15 => some(self.shorthand_assignment_value_symbol(node!(a)).map(|it| it.0)),
            16 => some(
                self.resolve_name(node!(a), text, SymbolFlags::from_bits_truncate(b), c != 0)
                    .map(|it| it.0),
            ),
            17 => {
                let found =
                    self.copy_symbols_in_scope(node!(a), SymbolFlags::from_bits_truncate(b), None);
                let found: Vec<SymbolRef> = found.into_iter().map(|it| self.symbol(it)).collect();
                types!(found)
            }
            18 => {
                let node = node!(a);
                match self.c.hir(node.file).data(node.node) {
                    NodeData::Param(p) => {
                        let p: ParamId = p;
                        i64::from(self.c.is_optional_parameter(node.file, p))
                    }
                    _ => NONE,
                }
            }
            19 => {
                let node = node!(a);
                let value = match self.c.hir(node.file).data(node.node) {
                    NodeData::EnumMember(member) => self.c.enum_member_value(node.file, member),
                    NodeData::Expr(e) => self.c.constant_value(node.file, e),
                    _ => None,
                };
                match value {
                    Some(EnumValue::Number(bits)) => {
                        out.words.extend([bits as u32, (bits >> 32) as u32]);
                        2
                    }
                    Some(EnumValue::String(atom)) => {
                        let bytes = self.c.atoms().bytes(atom);
                        1_000_000_000 + text!(bytes)
                    }
                    None => NONE,
                }
            }
            30 => {
                let (flags, object_flags) = (self.type_flags(ty).bits(), self.object_flags(ty).bits());
                let own = self.symbol_of_type(ty).map_or(0, |it| it.0 + 1);
                let alias = self.alias_symbol(ty).map_or(0, |it| it.0 + 1);
                let (kind, bits) = match self.literal_value(ty) {
                    None => (0, 0),
                    Some(LiteralValue::String(value)) => {
                        out.bytes.extend_from_slice(value);
                        (1, value.len() as u64)
                    }
                    Some(LiteralValue::Number(value)) => (2, value.to_bits()),
                    Some(LiteralValue::BigInt { negative, base10 }) => {
                        out.bytes.extend_from_slice(base10);
                        (3 + u32::from(negative), base10.len() as u64)
                    }
                };
                out.words
                    .extend([flags, object_flags, own, alias, kind, bits as u32, (bits >> 32) as u32]);
                7
            }
            31 => types!(self.constituents(ty)),
            32 => types!(self.type_arguments(ty)),
            33 => types!(self.alias_type_arguments(ty)),
            34 => match self.tuple_info(ty) {
                Some(info) => {
                    out.words.extend([info.min_length, info.fixed_length, u32::from(info.readonly)]);
                    out.words.extend(info.element_flags.iter().map(|it| u32::from(it.bits())));
                    out.words.len() as i64
                }
                None => NONE,
            },
            35 => {
                let op = [
                    TypeOp::Apparent,
                    TypeOp::BaseConstraint,
                    TypeOp::Awaited,
                    TypeOp::Widened,
                    TypeOp::BaseTypeOfLiteral,
                    TypeOp::NonNullable,
                    TypeOp::Target,
                ][b as usize];
                some(self.type_op(op, ty).map(|it| it.0))
            }
            36 => {
                let test = [TypeTest::Array, TypeTest::Tuple, TypeTest::ArrayLike, TypeTest::Error, TypeTest::Unresolved]
                    [b as usize];
                i64::from(self.type_test(test, ty))
            }
            37 => i64::from(self.is_related(Relation::Assignable, ty, TypeId(b))),
            38 => types!(self.base_types(ty)),
            39 => types!(self.properties_of_type(ty)),
            40 => some(self.property_of_type(ty, text).map(|it| it.0)),
            41 => {
                for info in self.index_infos_of_type(ty) {
                    let declaration = info.declaration.map_or(0, |it| state.node_id(it) + 1);
                    out.words
                        .extend([info.key_type.0, info.ty.0, u32::from(info.is_readonly), declaration]);
                }
                out.words.len() as i64
            }
            42 => {
                let kind = if b == 0 { SignatureKind::Call } else { SignatureKind::Construct };
                types!(self.signatures_of_type(ty, kind))
            }
            43 => {
                let enclosing = (b != 0).then(|| node(state, b - 1)).flatten();
                let flags = TypeFormatFlags::from_bits_truncate(c);
                let printed = self.type_to_string(ty, enclosing, flags);
                text!(&printed)
            }
            44 => {
                let mut types: SmallVec<[TypeId; 3]> = SmallVec::from_slice(&[ty]);
                if b & 4 != 0 {
                    types.push(TypeId::UNDEFINED);
                }
                if b & 8 != 0 {
                    types.push(TypeId::NULL);
                }
                i64::from(self.c.union(&types).0)
            }
            45 => i64::from(
                [
                    TypeId::ANY,
                    TypeId::STRING,
                    TypeId::NUMBER,
                    TypeId::BOOLEAN,
                    TypeId::BIGINT,
                    TypeId::SYMBOL,
                    TypeId::UNDEFINED,
                ][a as usize]
                    .0,
            ),
            50 => {
                let info = self.symbol_info(symbol);
                let value = self.value_declaration(symbol).map_or(0, |it| state.node_id(it) + 1);
                out.words.extend([info.flags.bits(), info.check_flags.bits(), value]);
                text!(info.name)
            }
            51 => {
                for &declaration in self.declarations(symbol) {
                    out.words.push(state.node_id(declaration));
                }
                out.words.len() as i64
            }
            52 => i64::from(self.type_of_symbol(symbol).0),
            53 => i64::from(self.declared_type_of_symbol(symbol).0),
            54 => i64::from(self.type_of_symbol_at_location(symbol, node!(b)).0),
            55 => some(self.symbol_op(SymbolOp::Aliased, symbol).map(|it| it.0)),
            56 => types!(self.symbol_table(SymbolTable::ExportsOfModule, symbol)),
            60 => {
                let info = self.signature_info(signature);
                let declaration = info.declaration.map_or(0, |it| state.node_id(it) + 1);
                let this = info.this_parameter.map_or(0, |it| it.0 + 1);
                out.words.extend([declaration, this, info.parameters.len() as u32]);
                out.words.extend(info.parameters.iter().map(|it| it.0));
                out.words.extend(info.type_parameters.iter().map(|it| it.0));
                out.words.len() as i64
            }
            61 => i64::from(self.return_type_of_signature(signature).0),
            62 => match self.type_predicate_of_signature(signature) {
                Some(predicate) => {
                    out.words.extend([
                        predicate.kind as u32,
                        predicate.parameter_index.map_or(0, |it| it + 1),
                        predicate.ty.map_or(0, |it| it.0 + 1),
                    ]);
                    text!(predicate.parameter_name)
                }
                None => NONE,
            },
            63 => {
                let printed = self.signature_to_string(signature);
                text!(&printed)
            }
            _ => -3,
        }
    }
}
