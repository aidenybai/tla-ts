use std::collections::HashSet;

use crate::js::format_number;

use crate::sany::nodes::{
    Arena, DefKind, Location, NodeId, NodeKind, Subst, CONSTANT_DECL_KIND, VARIABLE_DECL_KIND,
};

pub struct XmlError {
    pub class: &'static str,
    pub message: String,
}

enum Content {
    Empty,
    Text(String),
    Cdata(String),
}

struct XmlElement {
    tag: &'static str,
    content: Content,
    children: Vec<XmlElement>,
}

type XmlResult<T> = Result<T, XmlError>;

fn create_element(tag: &'static str, children: Vec<XmlElement>) -> XmlElement {
    XmlElement { tag, content: Content::Empty, children }
}

fn create_text(tag: &'static str, text: impl ToString) -> XmlElement {
    XmlElement { tag, content: Content::Text(text.to_string()), children: vec![] }
}

fn escape_xml(text: &str, output: &mut String) {
    for character in text.chars() {
        match character {
            '&' => output.push_str("&amp;"),
            '<' => output.push_str("&lt;"),
            '>' => output.push_str("&gt;"),
            '\r' => output.push_str("&#13;"),
            character if character as u32 >= 0x10000 => {
                output.push_str(&format!("&#{};", character as u32));
            }
            character => output.push(character),
        }
    }
}

fn is_unrepresentable(character: char) -> bool {
    let code = character as u32;
    !(matches!(character, '\t' | '\n' | '\r')
        || (0x20..=0xD7FF).contains(&code)
        || (0xE000..=0xFFFD).contains(&code)
        || code >= 0x10000)
}

fn find_unrepresentable(element: &XmlElement) -> Option<(&'static str, char)> {
    let text = match &element.content {
        Content::Cdata(text) | Content::Text(text) => Some(text),
        Content::Empty => None,
    };
    if let Some(character) = text.and_then(|text| text.chars().find(|character| is_unrepresentable(*character))) {
        return Some((element.tag, character));
    }
    element.children.iter().find_map(find_unrepresentable)
}

fn print_element(element: &XmlElement, depth: usize, output: &mut String) {
    let indent = " ".repeat(depth * 2);
    match &element.content {
        Content::Cdata(data) if !data.is_empty() => {
            let data = data.replace("]]>", "]]]]><![CDATA[>");
            output.push_str(&format!("{indent}<{}><![CDATA[{data}]]></{}>\n", element.tag, element.tag));
            return;
        }
        Content::Text(text) if !text.is_empty() => {
            output.push_str(&format!("{indent}<{}>", element.tag));
            escape_xml(text, output);
            output.push_str(&format!("</{}>\n", element.tag));
            return;
        }
        _ => {}
    }
    if element.children.is_empty() {
        output.push_str(&format!("{indent}<{}/>\n", element.tag));
        return;
    }
    output.push_str(&format!("{indent}<{}>\n", element.tag));
    for child in &element.children {
        print_element(child, depth + 1, output);
    }
    output.push_str(&format!("{indent}</{}>\n", element.tag));
}

fn get_location_element(location: &Location) -> XmlElement {
    create_element(
        "location",
        vec![
            create_element(
                "column",
                vec![create_text("begin", location.begin_column), create_text("end", location.end_column)],
            ),
            create_element("line", vec![create_text("begin", location.begin_line), create_text("end", location.end_line)]),
            create_text("filename", location.file),
        ],
    )
}

fn get_hash_map_capacity(size: usize) -> u32 {
    let mut capacity = 16u32;
    while size as f64 > capacity as f64 * 0.75 {
        capacity *= 2;
    }
    capacity
}

fn get_hash_map_bucket(key: i32, capacity: u32) -> u32 {
    let key = key as u32;
    (key ^ (key >> 16)) & (capacity - 1)
}

fn trim_js_end(text: &str) -> &str {
    text.trim_end_matches(|character: char| {
        matches!(
            character,
            '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}'
                | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}'
        )
    })
}

struct Exporter<'a> {
    arena: &'a mut Arena,
    keys: HashSet<i32>,
    entries: Vec<(i32, XmlElement)>,
    is_other_bug_set: bool,
}

impl Exporter<'_> {
    fn get_reference_tag(&self, node: NodeId) -> &'static str {
        match &self.arena.node(node).kind {
            NodeKind::FormalParam { .. } => "FormalParamNodeRef",
            NodeKind::OpDecl { .. } => "OpDeclNodeRef",
            NodeKind::Module(_) => "ModuleNodeRef",
            NodeKind::Theorem { .. } => "TheoremNodeRef",
            NodeKind::Assume { .. } => "AssumeNodeRef",
            NodeKind::ThmOrAssumpDef(definition) => {
                if definition.is_theorem {
                    "TheoremDefRef"
                } else {
                    "AssumeDefRef"
                }
            }
            NodeKind::OpDef(definition) => match definition.def_kind {
                DefKind::UserDefined => "UserDefinedOpKindRef",
                DefKind::BuiltIn => "BuiltInKindRef",
                _ => "ModuleInstanceKindRef",
            },
            _ => unreachable!("a context node"),
        }
    }

    fn get_reference(&mut self, node: NodeId) -> XmlResult<XmlElement> {
        let uid = self.arena.fields(node).id;
        if self.keys.insert(uid) {
            let element = self.export_definition(node)?;
            self.entries.push((uid, element));
        }
        Ok(create_element(self.get_reference_tag(node), vec![create_text("UID", uid)]))
    }

    fn get_references(&mut self, nodes: &[NodeId]) -> XmlResult<Vec<XmlElement>> {
        nodes.iter().map(|node| self.get_reference(*node)).collect()
    }

    fn with_level(&self, mut element: XmlElement, node: NodeId) -> XmlElement {
        let fields = self.arena.fields(node);
        let mut head = vec![];
        if let Some(location) = self.arena.node(node).get_location() {
            head.push(get_location_element(&location));
        }
        if fields.level_checked != 0 {
            head.push(create_text("level", fields.level));
        }
        head.append(&mut element.children);
        element.children = head;
        element
    }

    fn get_params_element(&mut self, params: &[NodeId], is_leibniz_arg: Option<&[bool]>) -> XmlResult<XmlElement> {
        let mut children = Vec::with_capacity(params.len());
        for (index, param) in params.iter().enumerate() {
            let mut parts = vec![self.get_reference(*param)?];
            if is_leibniz_arg.and_then(|values| values.get(index)).copied().unwrap_or(false) {
                parts.push(create_element("leibniz", vec![]));
            }
            children.push(create_element("leibnizparam", parts));
        }
        Ok(create_element("params", children))
    }

    fn get_pre_comments_element(comments: &[String]) -> Vec<XmlElement> {
        if comments.is_empty() {
            return vec![];
        }
        let text: Vec<&str> =
            comments.iter().map(|comment| trim_js_end(comment)).filter(|comment| !comment.is_empty()).collect();
        vec![XmlElement { tag: "pre-comments", content: Content::Cdata(text.join("\n")), children: vec![] }]
    }

    fn export_definition(&mut self, node: NodeId) -> XmlResult<XmlElement> {
        match &self.arena.node(node).kind {
            NodeKind::FormalParam { name, arity, .. } => {
                let element = create_element("FormalParamNode", vec![create_text("uniquename", name), create_text("arity", arity)]);
                Ok(self.with_level(element, node))
            }
            NodeKind::OpDecl { name, arity, decl_kind, .. } => {
                let element = create_element(
                    "OpDeclNode",
                    vec![create_text("uniquename", name), create_text("arity", arity), create_text("kind", decl_kind)],
                );
                Ok(self.with_level(element, node))
            }
            NodeKind::OpDef(definition) => {
                let definition = definition.clone();
                match definition.def_kind {
                    DefKind::NumberedProofStep => {
                        return Err(XmlError {
                            class: "TlaUnsupportedError",
                            message: "java.lang.IllegalArgumentException: unsupported kind: 37 in xml export".to_string(),
                        })
                    }
                    DefKind::ModuleInstance => {
                        let mut children = vec![create_text("uniquename", &definition.name)];
                        if definition.is_local {
                            children.push(create_element("local", vec![]));
                        }
                        return Ok(self.with_level(create_element("ModuleInstanceKind", children), node));
                    }
                    DefKind::BuiltIn => {
                        let mut children =
                            vec![create_text("uniquename", &definition.name), create_text("arity", definition.arity)];
                        if let Some(params) = &definition.params {
                            children.push(self.get_params_element(params, definition.is_leibniz_arg.as_deref())?);
                        }
                        return Ok(self.with_level(create_element("BuiltInKind", children), node));
                    }
                    DefKind::UserDefined => {}
                }
                let (Some(body), Some(module)) = (definition.body, definition.module) else {
                    return Err(XmlError {
                        class: "TlaInvariantError",
                        message: format!("The definition of {} has no body", definition.name),
                    });
                };
                let mut children =
                    vec![create_text("uniquename", &definition.name), create_text("arity", definition.arity)];
                children.push(create_element("originalOperator", vec![self.get_reference(definition.source.unwrap_or(node))?]));
                children.push(create_element("originallyDefinedInModule", vec![self.get_reference(module)?]));
                children.push(create_element("body", vec![self.export_expression(body)?]));
                let params = definition.params.clone().unwrap_or_default();
                children.push(self.get_params_element(&params, definition.is_leibniz_arg.as_deref())?);
                children.extend(Self::get_pre_comments_element(&definition.pre_comments));
                if definition.in_recursive {
                    children.push(create_element("recursive", vec![]));
                }
                if definition.recursive_section >= 0 {
                    children.push(create_text("recursiveSection", definition.recursive_section));
                }
                if definition.is_local {
                    children.push(create_element("local", vec![]));
                }
                Ok(self.with_level(create_element("UserDefinedOpKind", children), node))
            }
            NodeKind::ThmOrAssumpDef(definition) => {
                let tag = if definition.is_theorem { "TheoremDefNode" } else { "AssumeDef" };
                let name = definition.name.clone();
                let body = definition.body;
                let element = create_element(tag, vec![create_text("uniquename", name), self.export_expression(body)?]);
                Ok(self.with_level(element, node))
            }
            NodeKind::Module(module) => {
                let location = module.location;
                let mut children = vec![get_location_element(&location)];
                children.extend(self.export_module_children(node)?);
                Ok(create_element("ModuleNode", children))
            }
            NodeKind::Theorem { definition, body, proof, is_suffices, .. } => {
                let (definition, body, proof, is_suffices) = (*definition, *body, *proof, *is_suffices);
                let mut children = vec![];
                if let Some(definition) = definition {
                    children.push(create_element("definition", vec![self.get_reference(definition)?]));
                }
                children.push(create_element("body", vec![self.export_expression(body)?]));
                if let Some(proof) = proof {
                    children.push(self.export_expression(proof)?);
                }
                if is_suffices {
                    children.push(create_element("suffices", vec![]));
                }
                Ok(self.with_level(create_element("TheoremNode", children), node))
            }
            NodeKind::Assume { definition, body, location } => {
                let (definition, body, location) = (*definition, *body, *location);
                let mut children = vec![get_location_element(&location)];
                let body_fields = self.arena.fields(body);
                if body_fields.level_checked != 0 {
                    children.push(create_text("level", body_fields.level));
                }
                if let Some(definition) = definition {
                    children.push(create_element("definition", vec![self.get_reference(definition)?]));
                }
                children.push(create_element("body", vec![self.export_expression(body)?]));
                Ok(create_element("AssumeNode", children))
            }
            _ => unreachable!("a context node"),
        }
    }

    fn export_module_children(&mut self, module: NodeId) -> XmlResult<Vec<XmlElement>> {
        let data = self.arena.node(module).module().expect("a module");
        let mut extends: Vec<String> =
            data.extendees.iter().map(|extendee| self.arena.node(*extendee).get_name().to_string()).collect();
        let name = data.name.clone();
        let top_level = data.top_level.clone();
        let inner_modules: Vec<NodeId> =
            data.definitions.iter().copied().filter(|definition| self.arena.node(*definition).is_module()).collect();
        extends.sort();
        extends.dedup();
        let mut children = vec![
            create_text("uniquename", name),
            create_element("extends", extends.into_iter().map(|name| create_text("uniquename", name)).collect()),
        ];
        let constants = self.arena.get_declarations(module, CONSTANT_DECL_KIND);
        children.extend(self.get_references(&constants)?);
        let variables = self.arena.get_declarations(module, VARIABLE_DECL_KIND);
        children.extend(self.get_references(&variables)?);
        let definitions = self.arena.get_op_defs(module);
        children.extend(self.get_references(&definitions)?);
        for node in top_level {
            let element = match self.arena.node(node).kind {
                NodeKind::Instance { .. } | NodeKind::UseOrHide { .. } => self.export_expression(node)?,
                _ => self.get_reference(node)?,
            };
            children.push(element);
        }
        children.extend(self.get_references(&inner_modules)?);
        Ok(children)
    }

    fn export_subst(&mut self, subst: Subst) -> XmlResult<XmlElement> {
        let operator = self.get_reference(subst.op)?;
        let expression = self.export_expression(subst.expr)?;
        Ok(create_element("Subst", vec![operator, expression]))
    }

    fn export_application(&mut self, node: NodeId) -> XmlResult<XmlElement> {
        let application = self.arena.node(node).appl().expect("an application").clone();
        let operator_name = self.arena.node(application.operator).get_name();
        let last = application.operands.last().copied().flatten();
        if operator_name == "$Case" && application.operands.len() > 1 {
            if let Some(last_application) = last.and_then(|last| self.arena.node(last).appl()) {
                if self.arena.node(last_application.operator).get_name() == "$Pair"
                    && matches!(last_application.operands.first(), None | Some(None))
                {
                    self.is_other_bug_set = true;
                }
            }
        }
        let operator = self.get_reference(application.operator)?;
        let mut operands = Vec::with_capacity(application.operands.len());
        for (index, operand) in application.operands.iter().enumerate() {
            let is_other = match operand {
                None => true,
                Some(operand) => index == 0 && self.is_other_bug_set && self.arena.node(*operand).is_absent(),
            };
            operands.push(match operand {
                Some(operand) if !is_other => self.export_expression(*operand)?,
                _ => create_element("StringNode", vec![create_text("StringValue", "$Other")]),
            });
        }
        let mut children = vec![create_element("operator", vec![operator]), create_element("operands", operands)];
        if application.unbounded.is_some() || application.bounded.is_some() {
            let tuple_ors = application.tuple_ors.as_deref();
            let is_tuple = |index: usize| tuple_ors.and_then(|values| values.get(index)).copied().unwrap_or(false);
            let mut symbols = vec![];
            for (index, symbol) in application.unbounded.iter().flatten().enumerate() {
                let mut parts = vec![self.get_reference(*symbol)?];
                if is_tuple(index) {
                    parts.push(create_element("tuple", vec![]));
                }
                symbols.push(create_element("unbound", parts));
            }
            for (index, group) in application.bounded.iter().flatten().enumerate() {
                let mut parts = self.get_references(group)?;
                if is_tuple(index) {
                    parts.push(create_element("tuple", vec![]));
                }
                parts.push(self.export_expression(application.ranges[index])?);
                symbols.push(create_element("bound", parts));
            }
            children.push(create_element("boundSymbols", symbols));
        }
        Ok(create_element("OpApplNode", children))
    }

    fn export_fact(&mut self, fact: NodeId) -> XmlResult<XmlElement> {
        match self.arena.node(fact).kind {
            NodeKind::Module(_) | NodeKind::OpDef(_) => self.get_reference(fact),
            _ => self.export_expression(fact),
        }
    }

    fn export_facts(&mut self, facts: &[NodeId]) -> XmlResult<Vec<XmlElement>> {
        facts.iter().map(|fact| self.export_fact(*fact)).collect()
    }

    fn export_expression(&mut self, node: NodeId) -> XmlResult<XmlElement> {
        let element = match &self.arena.node(node).kind {
            NodeKind::OpAppl(_) => self.export_application(node)?,
            NodeKind::Numeral { value, .. } => create_element("NumeralNode", vec![create_text("IntValue", value)]),
            NodeKind::String { value, .. } => create_element("StringNode", vec![create_text("StringValue", value)]),
            NodeKind::Decimal { mantissa, exponent, integral_part, fractional_part, .. } => create_element(
                "DecimalNode",
                vec![
                    create_text("mantissa", mantissa),
                    create_text("exponent", exponent),
                    create_text("integralPart", integral_part),
                    create_text("fractionalPart", fractional_part),
                ],
            ),
            NodeKind::LetIn { op_defs, body, .. } => {
                let (op_defs, body) = (op_defs.clone(), *body);
                let body = self.export_expression(body)?;
                create_element(
                    "LetInNode",
                    vec![create_element("body", vec![body]), create_element("opDefs", self.get_references(&op_defs)?)],
                )
            }
            NodeKind::Label { name, params, body, .. } => {
                let (name, params, body) = (name.clone(), params.clone(), *body);
                let body = self.export_expression(body)?;
                create_element(
                    "LabelNode",
                    vec![
                        create_text("uniquename", name),
                        create_text("arity", params.len()),
                        create_element("body", vec![body]),
                        create_element("params", self.get_references(&params)?),
                    ],
                )
            }
            NodeKind::OpArg { op, .. } => {
                let op = *op;
                create_element("OpArgNode", vec![create_element("argument", vec![self.get_reference(op)?])])
            }
            NodeKind::At { except, component, .. } => {
                let object = self.arena.node(*except).appl().and_then(|except| except.operands.first().copied().flatten());
                let components =
                    self.arena.node(*component).appl().and_then(|component| component.operands.first().copied().flatten());
                let (Some(object), Some(components)) = (object, components) else {
                    return Err(XmlError {
                        class: "TlaInvariantError",
                        message: "An @ refers to an incomplete EXCEPT".to_string(),
                    });
                };
                let object = self.export_expression(object)?;
                let components = self.export_expression(components)?;
                create_element("AtNode", vec![object, components])
            }
            NodeKind::SubstIn { is_ap, substs, body, instantiating_module, instantiated_module, .. } => {
                let (is_ap, substs, body, from, to) =
                    (*is_ap, substs.clone(), *body, *instantiating_module, *instantiated_module);
                let substs = substs.iter().map(|subst| self.export_subst(*subst)).collect::<XmlResult<Vec<_>>>()?;
                let body = self.export_expression(body)?;
                let from = self.get_reference(from)?;
                let to = self.get_reference(to)?;
                create_element(
                    if is_ap { "APSubstInNode" } else { "SubstInNode" },
                    vec![
                        create_element("substs", substs),
                        create_element("body", vec![body]),
                        create_element("instFrom", vec![from]),
                        create_element("instTo", vec![to]),
                    ],
                )
            }
            NodeKind::Instance { name, is_local, params, module, substs, location } => {
                let (name, is_local, params, module, substs, location) =
                    (name.clone(), *is_local, params.clone(), *module, substs.clone(), *location);
                let substs = substs.iter().map(|subst| self.export_subst(*subst)).collect::<XmlResult<Vec<_>>>()?;
                let params = self.get_references(&params)?;
                let mut children = vec![get_location_element(&location), create_text("level", 0)];
                if let Some(name) = name {
                    children.push(create_text("uniquename", name));
                }
                children.push(create_text("module", self.arena.node(module).get_name()));
                children.push(create_element("substs", substs));
                children.push(create_element("params", params));
                if is_local {
                    children.push(create_element("local", vec![]));
                }
                return Ok(create_element("InstanceNode", children));
            }
            NodeKind::UseOrHide { facts, defs, is_only, is_hide, .. } => {
                let (facts, defs, is_only, is_hide) = (facts.clone(), defs.clone(), *is_only, *is_hide);
                let mut children = vec![
                    create_element("facts", self.export_facts(&facts)?),
                    create_element("defs", self.get_references(&defs)?),
                ];
                if is_only {
                    children.push(create_element("only", vec![]));
                }
                if is_hide {
                    children.push(create_element("hide", vec![]));
                }
                create_element("UseOrHideNode", children)
            }
            NodeKind::NewSymb { declaration, set, .. } => {
                let (declaration, set) = (*declaration, *set);
                let mut children = vec![self.get_reference(declaration)?];
                if let Some(set) = set {
                    children.push(self.export_expression(set)?);
                }
                create_element("NewSymbNode", children)
            }
            NodeKind::AssumeProve { assumptions, goal, is_suffices, is_boxed, .. } => {
                let (assumptions, goal, is_suffices, is_boxed) = (assumptions.clone(), *goal, *is_suffices, *is_boxed);
                let assumes =
                    assumptions.iter().map(|assumption| self.export_expression(*assumption)).collect::<XmlResult<Vec<_>>>()?;
                let mut children =
                    vec![create_element("assumes", assumes), create_element("prove", vec![self.export_expression(goal)?])];
                if is_suffices {
                    children.push(create_element("suffices", vec![]));
                }
                if is_boxed {
                    children.push(create_element("boxed", vec![]));
                }
                create_element("AssumeProveNode", children)
            }
            NodeKind::LeafProof { facts, defs, is_omitted, is_only, .. } => {
                let (facts, defs, is_omitted, is_only) = (facts.clone(), defs.clone(), *is_omitted, *is_only);
                if is_omitted {
                    create_element("omitted", vec![])
                } else if facts.is_empty() && defs.is_empty() {
                    create_element("obvious", vec![])
                } else {
                    let mut children = vec![
                        create_element("facts", self.export_facts(&facts)?),
                        create_element("defs", self.get_references(&defs)?),
                    ];
                    if is_only {
                        children.push(create_element("only", vec![]));
                    }
                    create_element("by", children)
                }
            }
            NodeKind::NonLeafProof { steps, proof_level, .. } => {
                let (steps, proof_level) = (steps.clone(), *proof_level);
                let mut children = vec![create_text("proofLevel", format_number(proof_level))];
                for step in steps {
                    children.push(match self.arena.node(step).kind {
                        NodeKind::Theorem { .. } => self.get_reference(step)?,
                        _ => self.export_expression(step)?,
                    });
                }
                create_element("steps", children)
            }
            NodeKind::DefStep { defs, .. } => {
                let defs = defs.clone();
                create_element("DefStepNode", self.get_references(&defs)?)
            }
            _ => unreachable!("an exported node"),
        };
        Ok(self.with_level(element, node))
    }
}

pub fn export_sany_xml(arena: &mut Arena, modules: &[NodeId]) -> XmlResult<String> {
    let root = *modules.last().expect("a root module");
    let mut exporter = Exporter { arena, keys: HashSet::new(), entries: vec![], is_other_bug_set: false };
    let module_references = exporter.get_references(modules)?;
    let capacity = get_hash_map_capacity(exporter.entries.len());
    let mut entries = std::mem::take(&mut exporter.entries);
    entries.sort_by_key(|entry| get_hash_map_bucket(entry.0, capacity));
    let context = create_element(
        "context",
        entries.into_iter().map(|entry| create_element("entry", vec![create_text("UID", entry.0), entry.1])).collect(),
    );
    let root_name = exporter.arena.node(root).get_name().to_string();
    let mut children = vec![create_text("RootModule", root_name), context];
    children.extend(module_references);
    let document = create_element("modules", children);
    if let Some((tag, character)) = find_unrepresentable(&document) {
        return Err(XmlError {
            class: "TlaUnsupportedError",
            message: format!(
                "The spec contains the character U+{:04X} in the {tag} element. XML 1.0 cannot represent that character in character data, not even as a numeric character reference, so the spec cannot be exported until the character is removed from it.",
                character as u32
            ),
        });
    }
    let mut output = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"no\"?>\n");
    print_element(&document, 0, &mut output);
    Ok(output)
}
