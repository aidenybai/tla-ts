#[derive(Clone, Copy, PartialEq, Eq)]
enum NodeKind {
    Constant,
    Set,
    Sequence,
    Record,
    RecordPair,
    Function,
    Subset,
    FunctionPair,
}

struct PrintedNode {
    kind: NodeKind,
    first: usize,
    last: usize,
    children: Vec<PrintedNode>,
}

struct Delimiters {
    open: &'static str,
    close: &'static str,
    pad: &'static str,
    separator: &'static str,
    divider: &'static str,
    divider_pad: &'static str,
}

const WIDTH: i64 = 80;

const MAXIMUM_RECURSION_DEPTH: usize = 1000;

fn get_delimiters(kind: NodeKind) -> Delimiters {
    match kind {
        NodeKind::Set => Delimiters { open: "{ ", close: " }", pad: "  ", separator: ",", divider: "", divider_pad: "" },
        NodeKind::Sequence => Delimiters { open: "<< ", close: " >>", pad: "   ", separator: ",", divider: "", divider_pad: "" },
        NodeKind::Subset => Delimiters { open: "SUBSET ", close: " ", pad: " ", separator: ",", divider: "", divider_pad: "" },
        NodeKind::Function => {
            Delimiters { open: "( ", close: " )", pad: "  ", separator: " @@", divider: " :>", divider_pad: "    " }
        }
        _ => Delimiters { open: "[ ", close: " ]", pad: "  ", separator: ",", divider: " |->", divider_pad: "    " },
    }
}

fn is_whitespace(character: char) -> bool {
    let code = character as u32;
    (0x09..=0x0d).contains(&code)
        || (0x1c..=0x20).contains(&code)
        || code == 0x1680
        || ((0x2000..=0x200a).contains(&code) && code != 0x2007)
        || code == 0x2028
        || code == 0x2029
        || code == 0x205f
        || code == 0x3000
}

fn is_digit(character: Option<&char>) -> bool {
    character.is_some_and(|character| character.is_ascii_digit())
}

fn is_letter_or_digit(character: Option<&char>) -> bool {
    character.is_some_and(|character| character.is_alphanumeric())
}

fn open_node(kind: NodeKind, first: usize, last: usize) -> PrintedNode {
    PrintedNode { kind, first, last, children: vec![] }
}

enum Step {
    Parsed,
    Failed,
    Child(PrintedNode),
}

struct PrintedParser<'t> {
    text: &'t [char],
}

impl PrintedParser<'_> {
    fn skip_while(&self, index: usize, predicate: fn(Option<&char>) -> bool) -> usize {
        let mut end = index;
        while end < self.text.len() && predicate(self.text.get(end)) {
            end += 1;
        }
        end
    }

    fn skip_whitespace(&self, index: usize) -> Option<usize> {
        let mut end = index;
        while end < self.text.len() && is_whitespace(self.text[end]) {
            end += 1;
        }
        if end < self.text.len() {
            Some(end)
        } else {
            None
        }
    }

    fn starts_with(&self, prefix: &str, index: usize) -> bool {
        let mut position = index;
        for character in prefix.chars() {
            if self.text.get(position) != Some(&character) {
                return false;
            }
            position += 1;
        }
        true
    }

    fn to_step(node: Option<PrintedNode>) -> Step {
        match node {
            Some(node) => Step::Child(node),
            None => Step::Failed,
        }
    }

    fn resume_items(
        &self,
        node: &mut PrintedNode,
        item: Option<PrintedNode>,
        close: char,
        pair_kind: Option<NodeKind>,
        separator: &str,
    ) -> Step {
        if let Some(item) = item {
            let item_last = item.last;
            node.children.push(item);
            let Some(after_item) = self.skip_whitespace(item_last + 1) else {
                return Step::Failed;
            };
            node.last = if self.starts_with(separator, after_item) { after_item + separator.chars().count() } else { after_item };
        }
        let Some(position) = self.skip_whitespace(node.last) else {
            return Step::Failed;
        };
        if self.text[position] != close {
            return match pair_kind {
                None => Self::to_step(self.parse(position)),
                Some(kind) => Step::Child(open_node(kind, position, position)),
            };
        }
        node.last = position;
        Step::Parsed
    }

    fn resume_pair(&self, node: &mut PrintedNode, part: Option<PrintedNode>, divider: &str) -> Step {
        let Some(part) = part else {
            return Self::to_step(self.parse(node.last));
        };
        if node.children.len() == 1 {
            node.last = part.last;
            node.children.push(part);
            return Step::Parsed;
        }
        let part_last = part.last;
        node.children = vec![part];
        let Some(divider_index) = self.skip_whitespace(part_last + 1) else {
            return Step::Failed;
        };
        if !self.starts_with(divider, divider_index) {
            return Step::Failed;
        }
        match self.skip_whitespace(divider_index + divider.chars().count()) {
            Some(right_index) => Self::to_step(self.parse(right_index)),
            None => Step::Failed,
        }
    }

    fn resume(&self, node: &mut PrintedNode, child: Option<PrintedNode>) -> Step {
        match node.kind {
            NodeKind::Set => self.resume_items(node, child, '}', None, ","),
            NodeKind::Sequence => {
                let step = self.resume_items(node, child, '>', None, ",");
                if !matches!(step, Step::Parsed) {
                    return step;
                }
                if node.last + 1 >= self.text.len() {
                    return Step::Failed;
                }
                node.last += 1;
                Step::Parsed
            }
            NodeKind::Record => self.resume_items(node, child, ']', Some(NodeKind::RecordPair), ","),
            NodeKind::RecordPair => self.resume_pair(node, child, "|->"),
            NodeKind::Function => self.resume_items(node, child, ')', Some(NodeKind::FunctionPair), "@@"),
            NodeKind::Subset => {
                if let Some(child) = child {
                    node.last = child.last;
                    node.children = vec![child];
                    return Step::Parsed;
                }
                match self.skip_whitespace(node.last) {
                    Some(element_index) => Self::to_step(self.parse(element_index)),
                    None => Step::Failed,
                }
            }
            NodeKind::FunctionPair => self.resume_pair(node, child, ":>"),
            NodeKind::Constant => Step::Failed,
        }
    }

    fn parse_interval(&self, first: usize) -> Option<PrintedNode> {
        let low_end = self.skip_while(first, is_digit);
        if !self.starts_with("..", low_end) || !is_digit(self.text.get(low_end + 2)) {
            return None;
        }
        Some(open_node(NodeKind::Constant, first, self.skip_while(low_end + 2, is_digit) - 1))
    }

    fn parse_constant(&self, first: usize) -> Option<PrintedNode> {
        let character = self.text[first];
        if character == '"' {
            let closing = (first + 1..self.text.len()).find(|index| self.text[*index] == '"')?;
            return Some(open_node(NodeKind::Constant, first, closing));
        }
        if character.is_ascii_digit() {
            if let Some(interval) = self.parse_interval(first) {
                return Some(interval);
            }
        }
        if character == '-' {
            if first + 1 >= self.text.len() {
                return None;
            }
            return Some(open_node(NodeKind::Constant, first, self.skip_while(first + 1, is_digit) - 1));
        }
        if !is_letter_or_digit(Some(&character)) {
            return None;
        }
        Some(open_node(NodeKind::Constant, first, self.skip_while(first, is_letter_or_digit) - 1))
    }

    fn parse(&self, index: usize) -> Option<PrintedNode> {
        let first = self.skip_whitespace(index)?;
        match self.text[first] {
            '{' => Some(open_node(NodeKind::Set, first, first + 1)),
            '<' => Some(open_node(NodeKind::Sequence, first, first + 2)),
            '[' => Some(open_node(NodeKind::Record, first, first + 1)),
            '(' => Some(open_node(NodeKind::Function, first, first + 1)),
            _ if self.starts_with("SUBSET", first) => Some(open_node(NodeKind::Subset, first, first + 6)),
            _ => self.parse_constant(first),
        }
    }

    fn parse_composite(&self, first: PrintedNode, depth: usize) -> Option<PrintedNode> {
        if depth >= MAXIMUM_RECURSION_DEPTH {
            return None;
        }
        let mut node = first;
        let mut child: Option<PrintedNode> = None;
        loop {
            match self.resume(&mut node, child.take()) {
                Step::Parsed => return Some(node),
                Step::Failed => return None,
                Step::Child(step) => {
                    child = Some(if step.kind != NodeKind::Constant { self.parse_composite(step, depth + 1)? } else { step });
                }
            }
        }
    }
}

struct Formatter<'t> {
    text: &'t [char],
    formatted: String,
}

impl Formatter<'_> {
    fn get_length(node: &PrintedNode) -> i64 {
        (node.last - node.first + 1) as i64
    }

    fn write_node(&mut self, node: &PrintedNode) {
        self.formatted.extend(&self.text[node.first..=node.last]);
    }

    fn format(&mut self, node: &PrintedNode, column_width: i64, trailer_width: i64, left_pad: &str) -> bool {
        if Self::get_length(node) <= column_width - trailer_width || node.kind == NodeKind::Constant {
            self.write_node(node);
            return true;
        }
        if node.kind == NodeKind::RecordPair || node.kind == NodeKind::FunctionPair {
            return false;
        }
        let delimiters = get_delimiters(node.kind);
        let inner_width = column_width - delimiters.open.len().max(delimiters.pad.len()) as i64;
        let inner_trailer = trailer_width + delimiters.close.len() as i64;
        let inner_pad = format!("{left_pad}{}", delimiters.pad);
        self.formatted.push_str(delimiters.open);
        let is_formatted = if node.kind == NodeKind::Function || node.kind == NodeKind::Record {
            self.format_pairs(&node.children, inner_width, inner_trailer, &inner_pad, &delimiters)
        } else {
            self.format_items(&node.children, inner_width, inner_trailer, &inner_pad, delimiters.separator)
        };
        self.formatted.push_str(delimiters.close);
        is_formatted
    }

    fn format_items(&mut self, items: &[PrintedNode], column_width: i64, trailer_width: i64, left_pad: &str, separator: &str) -> bool {
        for (index, item) in items.iter().enumerate() {
            let is_last = index == items.len() - 1;
            if !self.format(item, column_width, if is_last { trailer_width } else { separator.len() as i64 }, left_pad) {
                return false;
            }
            if !is_last {
                self.formatted.push_str(&format!("{separator}\n{left_pad}"));
            }
        }
        true
    }

    fn format_pairs(
        &mut self,
        pairs: &[PrintedNode],
        column_width: i64,
        trailer_width: i64,
        left_pad: &str,
        delimiters: &Delimiters,
    ) -> bool {
        for (index, pair) in pairs.iter().enumerate() {
            let is_last = index == pairs.len() - 1;
            let left = &pair.children[0];
            let right = &pair.children[1];
            let ending = if is_last { String::new() } else { format!("{}\n{left_pad}", delimiters.separator) };
            let pair_length = Self::get_length(left) + delimiters.divider.len() as i64 + 1 + Self::get_length(right);
            let fits_on_one_line = if is_last {
                pair_length <= column_width - trailer_width
            } else {
                pair_length + delimiters.separator.len() as i64 <= column_width
            };
            if fits_on_one_line {
                self.write_node(left);
                self.formatted.push_str(&format!("{} ", delimiters.divider));
                self.write_node(right);
                self.formatted.push_str(&ending);
                continue;
            }
            if Self::get_length(left) + delimiters.divider.len() as i64 <= column_width {
                self.write_node(left);
            } else if !self.format(left, column_width, trailer_width + delimiters.divider.len() as i64, left_pad) {
                return false;
            }
            self.formatted.push_str(&format!("{}\n{left_pad}{}", delimiters.divider, delimiters.divider_pad));
            let right_pad = format!("{left_pad}{}", delimiters.divider_pad);
            if !self.format(
                right,
                column_width - delimiters.divider_pad.len() as i64,
                if is_last { trailer_width } else { delimiters.separator.len() as i64 },
                &right_pad,
            ) {
                return false;
            }
            self.formatted.push_str(&ending);
        }
        true
    }
}

pub fn pretty_print(text: String) -> String {
    let characters: Vec<char> = text.chars().collect();
    if characters.is_empty() {
        return text;
    }
    let parser = PrintedParser { text: &characters };
    let tree = match parser.parse(0) {
        Some(node) if node.kind != NodeKind::Constant => parser.parse_composite(node, 0),
        other => other,
    };
    let Some(tree) = tree else {
        return text;
    };
    if tree.last < characters.len() - 1 {
        return text;
    }
    let mut formatter = Formatter { text: &characters, formatted: String::new() };
    if formatter.format(&tree, WIDTH, 0, "") {
        formatter.formatted
    } else {
        text
    }
}
