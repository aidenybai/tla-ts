use std::rc::Rc;

use super::ast::{
    create_normalized_pcal_expr, create_pcal_base, create_pcal_base_at, create_pcal_expr, create_pcal_names,
    create_pcal_stmt, create_pcal_token, get_element, get_labeled_label, get_pcal_location, get_pcal_token_width,
    normalize_pcal_expr, substitute_pcal_expr, to_labeled_stmt, PcalAlgorithm, PcalAlgorithmKind, PcalBase, PcalExpr,
    PcalLhs, PcalNames, PcalPVarDecl, PcalProcedure, PcalProcess, PcalSingleAssign, PcalStmtKind, PcalStmtRef,
    PcalTokenRef, PCAL_TOKEN_ADDED, PCAL_TOKEN_BUILTIN, PCAL_TOKEN_IDENT, PCAL_TOKEN_STRING,
};
use super::parse::PcalParseResult;
use super::{create_pcal_bug_error, create_pcal_error, create_pcal_node_error, PcalResult};

const PCAL_SYMBOL_GLOBAL: usize = 0;
const PCAL_SYMBOL_LABEL: usize = 1;
const PCAL_SYMBOL_PROCEDURE: usize = 2;
const PCAL_SYMBOL_PROCESS: usize = 3;
const PCAL_SYMBOL_PROCESS_VAR: usize = 4;
const PCAL_SYMBOL_PROCEDURE_VAR: usize = 5;
const PCAL_SYMBOL_PARAMETER: usize = 6;

const PCAL_SYMBOL_TYPE_COUNT: usize = 7;

const PCAL_SYMBOL_TYPE_NAMES: [&str; 7] = [
    "Global variable",
    "Label",
    "Procedure",
    "Process",
    "Process variable",
    "Procedure variable",
    "Parameter",
];

const PCAL_VARIABLE_SYMBOLS: [usize; 4] =
    [PCAL_SYMBOL_GLOBAL, PCAL_SYMBOL_PROCESS_VAR, PCAL_SYMBOL_PROCEDURE_VAR, PCAL_SYMBOL_PARAMETER];

struct PcalSymbol {
    kind: usize,
    id: String,
    context: String,
    use_this: String,
}

struct PcalProcedureEntry {
    name: String,
    procedure_index: usize,
    initial_pc: Option<String>,
}

struct PcalSymbolTable {
    symbols: Vec<PcalSymbol>,
    procedures: Vec<PcalProcedureEntry>,
    process_names: Vec<String>,
    error_report: String,
}

fn find_symbol<'a>(table: &'a PcalSymbolTable, kind: usize, id: &str, context: &str) -> Option<&'a PcalSymbol> {
    table.symbols.iter().find(|symbol| symbol.id == id && symbol.context == context && symbol.kind == kind)
}

fn find_symbol_in_context<'a>(table: &'a PcalSymbolTable, id: &str, context: &str) -> Option<&'a PcalSymbol> {
    table.symbols.iter().find(|symbol| symbol.id == id && symbol.context == context)
}

fn find_procedure_index(table: &PcalSymbolTable, name: &str) -> usize {
    table.procedures.iter().position(|procedure| procedure.name == name).unwrap_or(table.procedures.len())
}

fn insert_symbol(table: &mut PcalSymbolTable, kind: usize, id: &str, context: &str) -> bool {
    let is_variable =
        kind == PCAL_SYMBOL_PROCEDURE_VAR || kind == PCAL_SYMBOL_PROCESS_VAR || kind == PCAL_SYMBOL_PARAMETER;
    let is_defined = if is_variable {
        find_symbol(table, PCAL_SYMBOL_GLOBAL, id, "").is_some() || find_symbol_in_context(table, id, context).is_some()
    } else {
        find_symbol(table, kind, id, context).is_some()
    };
    if is_defined {
        return false;
    }
    table.symbols.push(PcalSymbol {
        kind,
        id: id.to_string(),
        context: context.to_string(),
        use_this: id.to_string(),
    });
    true
}

fn use_this(table: &PcalSymbolTable, kind: usize, id: &str, context: &str) -> String {
    find_symbol(table, kind, id, context).map_or_else(|| id.to_string(), |symbol| symbol.use_this.clone())
}

fn use_this_var(table: &PcalSymbolTable, id: &str, context: &str) -> String {
    let Some(symbol) = find_symbol_in_context(table, id, context) else { return id.to_string() };
    if PCAL_VARIABLE_SYMBOLS.contains(&symbol.kind) {
        symbol.use_this.clone()
    } else {
        id.to_string()
    }
}

struct PcalSymbolExtractor {
    table: PcalSymbolTable,
}

impl PcalSymbolExtractor {
    fn extract_labeled_stmt(&mut self, labeled_stmt: &PcalStmtRef, context: &str) -> PcalResult<()> {
        let node = labeled_stmt.borrow();
        let PcalStmtKind::LabeledStmt { label, stmts } = &node.kind else {
            unreachable!("labeled statement expected")
        };
        if !insert_symbol(&mut self.table, PCAL_SYMBOL_LABEL, label, context) {
            self.table.error_report +=
                &format!("\nLabel {label} redefined at line {}, column {}", node.base.line, node.base.col);
        }
        for statement in stmts {
            self.extract_stmt(statement, context)?;
        }
        Ok(())
    }

    fn extract_stmts(&mut self, stmts: &[PcalStmtRef], context: &str) -> PcalResult<()> {
        for inner_stmt in stmts {
            self.extract_stmt(inner_stmt, context)?;
        }
        Ok(())
    }

    fn extract_labeled_stmts(&mut self, stmts: &[PcalStmtRef], context: &str) -> PcalResult<()> {
        for inner_stmt in stmts {
            self.extract_labeled_stmt(inner_stmt, context)?;
        }
        Ok(())
    }

    fn extract_stmt(&mut self, statement: &PcalStmtRef, context: &str) -> PcalResult<()> {
        let node = statement.borrow();
        match &node.kind {
            PcalStmtKind::While { unlab_do, lab_do, .. } => {
                self.extract_stmts(unlab_do, context)?;
                self.extract_labeled_stmts(lab_do, context)
            }
            PcalStmtKind::If { then_stmts, else_stmts, .. } => {
                self.extract_stmts(then_stmts, context)?;
                self.extract_stmts(else_stmts, context)
            }
            PcalStmtKind::With { do_stmts, .. } => self.extract_stmts(do_stmts, context),
            PcalStmtKind::LabelIf { unlab_then, lab_then, unlab_else, lab_else, .. } => {
                self.extract_stmts(unlab_then, context)?;
                self.extract_labeled_stmts(lab_then, context)?;
                self.extract_stmts(unlab_else, context)?;
                self.extract_labeled_stmts(lab_else, context)
            }
            PcalStmtKind::Either { ors } => {
                for stmts in ors {
                    self.extract_stmts(stmts, context)?;
                }
                Ok(())
            }
            PcalStmtKind::LabelEither { clauses } => {
                for clause in clauses {
                    self.extract_stmts(&clause.unlab_or, context)?;
                    self.extract_labeled_stmts(&clause.lab_or, context)?;
                }
                Ok(())
            }
            PcalStmtKind::Assign { .. }
            | PcalStmtKind::When { .. }
            | PcalStmtKind::PrintS { .. }
            | PcalStmtKind::Assert { .. }
            | PcalStmtKind::Skip
            | PcalStmtKind::Call { .. }
            | PcalStmtKind::Return { .. }
            | PcalStmtKind::CallReturn { .. }
            | PcalStmtKind::CallGoto { .. }
            | PcalStmtKind::Goto { .. } => Ok(()),
            other => Err(create_pcal_bug_error(&format!("Unexpected AST type {}", other.get_kind_name()))),
        }
    }

    fn extract_var_decl(&mut self, var: &str, base: &PcalBase, context: &str, kind: usize) {
        if !insert_symbol(&mut self.table, kind, var, context) {
            self.table.error_report += &format!(
                "\n{} {var} redefined at line {}, column {}",
                PCAL_SYMBOL_TYPE_NAMES[kind], base.line, base.col
            );
        }
    }

    fn extract_procedure(&mut self, procedure: &PcalProcedure, procedure_index: usize) -> PcalResult<()> {
        let is_redefined = find_procedure_index(&self.table, &procedure.name) < self.table.procedures.len();
        if is_redefined {
            self.table.error_report += &format!(
                "\nProcedure {} redefined at line {}, column {}",
                procedure.name, procedure.base.line, procedure.base.col
            );
        }
        if !is_redefined {
            let initial_pc = match procedure.body.first() {
                None => None,
                Some(first) => Some(get_labeled_label(to_labeled_stmt(first)?)),
            };
            self.table.procedures.push(PcalProcedureEntry { name: procedure.name.clone(), procedure_index, initial_pc });
        }
        insert_symbol(&mut self.table, PCAL_SYMBOL_PROCEDURE, &procedure.name, "");
        for declaration in &procedure.decls {
            self.extract_var_decl(&declaration.var, &declaration.base, &procedure.name, PCAL_SYMBOL_PROCEDURE_VAR);
        }
        for param in &procedure.params {
            self.extract_var_decl(&param.var, &param.base, &procedure.name, PCAL_SYMBOL_PARAMETER);
        }
        for statement in &procedure.body {
            self.extract_labeled_stmt(to_labeled_stmt(statement)?, &procedure.name)?;
        }
        Ok(())
    }

    fn extract_process(&mut self, process: &PcalProcess) -> PcalResult<()> {
        let is_redefined = self.table.process_names.contains(&process.name);
        if is_redefined {
            self.table.error_report += &format!(
                "\nProcess {} redefined at line {}, column {}",
                process.name, process.base.line, process.base.col
            );
        }
        if !is_redefined {
            self.table.process_names.push(process.name.clone());
        }
        insert_symbol(&mut self.table, PCAL_SYMBOL_PROCESS, &process.name, "");
        let kind = if process.name.is_empty() { PCAL_SYMBOL_GLOBAL } else { PCAL_SYMBOL_PROCESS_VAR };
        for declaration in &process.decls {
            self.extract_var_decl(&declaration.var, &declaration.base, &process.name, kind);
        }
        for statement in &process.body {
            self.extract_labeled_stmt(to_labeled_stmt(statement)?, &process.name)?;
        }
        Ok(())
    }
}

fn create_pcal_symbol_table(ast: &PcalAlgorithm) -> PcalResult<PcalSymbolTable> {
    let mut extractor = PcalSymbolExtractor {
        table: PcalSymbolTable {
            symbols: Vec::new(),
            procedures: Vec::new(),
            process_names: Vec::new(),
            error_report: String::new(),
        },
    };
    insert_symbol(&mut extractor.table, PCAL_SYMBOL_GLOBAL, "pc", "");
    if !ast.prcds.is_empty() {
        insert_symbol(&mut extractor.table, PCAL_SYMBOL_GLOBAL, "stack", "");
    }
    for declaration in &ast.decls {
        extractor.extract_var_decl(&declaration.var, &declaration.base, "", PCAL_SYMBOL_GLOBAL);
    }
    for (index, item) in ast.prcds.iter().enumerate() {
        extractor.extract_procedure(item, index)?;
    }
    match &ast.kind {
        PcalAlgorithmKind::Multiprocess { procs } => {
            for item in procs {
                extractor.extract_process(item)?;
            }
        }
        PcalAlgorithmKind::Uniprocess { body } => {
            for statement in body {
                extractor.extract_labeled_stmt(to_labeled_stmt(statement)?, "")?;
            }
        }
    }
    if !extractor.table.error_report.is_empty() {
        return Err(create_pcal_error(extractor.table.error_report));
    }
    Ok(extractor.table)
}

fn is_ambiguous(table: &PcalSymbolTable, id: &str) -> bool {
    table.symbols.iter().filter(|symbol| symbol.use_this == id).count() > 1
}

fn disambiguate_pcal_symbols(table: &mut PcalSymbolTable) -> bool {
    let mut is_renamed = false;
    for kind in 0..=PCAL_SYMBOL_TYPE_COUNT {
        for index in 0..table.symbols.len() {
            if table.symbols[index].kind != kind {
                continue;
            }
            table.symbols[index].use_this = table.symbols[index].id.clone();
            let mut suffix_length = 1;
            while kind > 0 && is_ambiguous(table, &table.symbols[index].use_this) {
                let symbol = &mut table.symbols[index];
                let suffix = if suffix_length == 1 {
                    "_".to_string()
                } else {
                    symbol
                        .context
                        .encode_utf16()
                        .nth(suffix_length - 2)
                        .map_or_else(|| kind.to_string(), |unit| String::from_utf16_lossy(&[unit]))
                };
                symbol.use_this.push_str(&suffix);
                suffix_length += 1;
            }
            if table.symbols[index].id != table.symbols[index].use_this {
                is_renamed = true;
            }
        }
    }
    is_renamed
}

fn check_for_default_init_value(table: &PcalSymbolTable) -> PcalResult<()> {
    let uses: Vec<String> = table
        .symbols
        .iter()
        .filter(|symbol| symbol.id == "defaultInitValue")
        .map(|symbol| format!("{} name", PCAL_SYMBOL_TYPE_NAMES[symbol.kind]))
        .collect();
    if !uses.is_empty() {
        return Err(create_pcal_error(format!("Cannot use `defaultInitValue' as {}", uses.join(" or "))));
    }
    Ok(())
}

struct PcalIdFixer<'a> {
    table: &'a mut PcalSymbolTable,
    log: &'a mut Vec<String>,
}

impl PcalIdFixer<'_> {
    fn fix_expr(&self, expression: &mut PcalExpr, context: &str) -> PcalResult<()> {
        let mut names: Vec<String> = Vec::new();
        let mut replacements = Vec::new();
        for line in &expression.tokens {
            for token in line {
                let token = token.borrow();
                if token.kind != PCAL_TOKEN_IDENT {
                    continue;
                }
                let use_me = use_this_var(self.table, &token.string, context);
                if names.contains(&token.string) || use_me == token.string {
                    continue;
                }
                names.push(token.string.clone());
                replacements.push(create_normalized_pcal_expr(vec![vec![create_ident_token(&use_me)]]));
            }
        }
        if !replacements.is_empty() {
            substitute_pcal_expr(expression, &replacements, &names, false)?;
        }
        Ok(())
    }

    fn fix_var_decl(&self, var: &mut String, val: &mut PcalExpr, context: &str) -> PcalResult<()> {
        *var = use_this_var(self.table, var, context);
        self.fix_expr(val, context)
    }

    fn fix_labels(&self, labels: &PcalNames, context: &str) {
        let mut labels = labels.borrow_mut();
        for label in labels.iter_mut() {
            *label = use_this(self.table, PCAL_SYMBOL_LABEL, label, context);
        }
    }

    fn fix_procedure_name(&self, name: &Option<String>, context: &str) -> Option<String> {
        name.as_ref().map(|name| use_this(self.table, PCAL_SYMBOL_PROCEDURE, name, context))
    }

    fn fix_labeled_stmt(&self, labeled_stmt: &PcalStmtRef, context: &str) -> PcalResult<()> {
        let stmts = {
            let mut node = labeled_stmt.borrow_mut();
            let PcalStmtKind::LabeledStmt { label, stmts } = &mut node.kind else {
                unreachable!("labeled statement expected")
            };
            *label = use_this(self.table, PCAL_SYMBOL_LABEL, label, context);
            stmts.clone()
        };
        for statement in &stmts {
            self.fix_stmt(statement, context)?;
        }
        Ok(())
    }

    fn fix_stmts(&self, stmts: &[PcalStmtRef], context: &str) -> PcalResult<()> {
        for inner_stmt in stmts {
            self.fix_stmt(inner_stmt, context)?;
        }
        Ok(())
    }

    fn fix_labeled_stmts(&self, stmts: &[PcalStmtRef], context: &str) -> PcalResult<()> {
        for inner_stmt in stmts {
            self.fix_labeled_stmt(inner_stmt, context)?;
        }
        Ok(())
    }

    fn fix_exprs(&self, exprs: &mut [PcalExpr], context: &str) -> PcalResult<()> {
        for expression in exprs {
            self.fix_expr(expression, context)?;
        }
        Ok(())
    }

    fn fix_stmt(&self, statement: &PcalStmtRef, context: &str) -> PcalResult<()> {
        if matches!(statement.borrow().kind, PcalStmtKind::LabeledStmt { .. }) {
            return self.fix_labeled_stmt(statement, context);
        }
        let mut node = statement.borrow_mut();
        let node = &mut *node;
        match &mut node.kind {
            PcalStmtKind::While { test, unlab_do, lab_do } => {
                self.fix_stmts(unlab_do, context)?;
                self.fix_labeled_stmts(lab_do, context)?;
                self.fix_expr(test, context)
            }
            PcalStmtKind::Assign { ass } => {
                for assign in ass.iter_mut() {
                    assign.lhs.var = use_this_var(self.table, &assign.lhs.var, context);
                    self.fix_expr(&mut assign.lhs.sub, context)?;
                    self.fix_expr(&mut assign.rhs, context)?;
                }
                Ok(())
            }
            PcalStmtKind::If { test, then_stmts, else_stmts } => {
                self.fix_stmts(then_stmts, context)?;
                self.fix_stmts(else_stmts, context)?;
                self.fix_expr(test, context)
            }
            PcalStmtKind::With { exp, do_stmts, .. } => {
                self.fix_expr(exp, context)?;
                self.fix_stmts(do_stmts, context)
            }
            PcalStmtKind::When { exp } | PcalStmtKind::PrintS { exp } | PcalStmtKind::Assert { exp } => {
                self.fix_expr(exp, context)
            }
            PcalStmtKind::Skip => Ok(()),
            PcalStmtKind::LabelIf { test, unlab_then, lab_then, unlab_else, lab_else } => {
                self.fix_expr(test, context)?;
                self.fix_stmts(unlab_then, context)?;
                self.fix_labeled_stmts(lab_then, context)?;
                self.fix_stmts(unlab_else, context)?;
                self.fix_labeled_stmts(lab_else, context)
            }
            PcalStmtKind::Call { return_to, to, args } => {
                *return_to = use_this(self.table, PCAL_SYMBOL_PROCEDURE, return_to, context);
                *to = use_this(self.table, PCAL_SYMBOL_PROCEDURE, to, context);
                self.fix_exprs(args, context)
            }
            PcalStmtKind::Return { from } => {
                *from = self.fix_procedure_name(from, context);
                Ok(())
            }
            PcalStmtKind::CallReturn { from, to, args } => {
                *from = self.fix_procedure_name(from, context);
                *to = use_this(self.table, PCAL_SYMBOL_PROCEDURE, to, context);
                self.fix_exprs(args, context)
            }
            PcalStmtKind::CallGoto { after, to, args } => {
                // Deviation from TLC 1.7.4: its translator resumes a call-goto at a name it never checks or renames.
                if find_symbol(self.table, PCAL_SYMBOL_LABEL, after, context).is_none() && after != "Done" {
                    return Err(create_pcal_error(format!(
                        "goto to non-existent label `{after}' at line {}, column {}",
                        node.base.line, node.base.col
                    )));
                }
                *after = use_this(self.table, PCAL_SYMBOL_LABEL, after, context);
                *to = use_this(self.table, PCAL_SYMBOL_PROCEDURE, to, context);
                self.fix_exprs(args, context)
            }
            PcalStmtKind::Goto { to } => {
                if find_symbol(self.table, PCAL_SYMBOL_LABEL, to, context).is_none() && to != "Done" {
                    return Err(create_pcal_error(format!(
                        "goto to non-existent label `{to}' at line {}, column {}",
                        node.base.line, node.base.col
                    )));
                }
                *to = use_this(self.table, PCAL_SYMBOL_LABEL, to, context);
                Ok(())
            }
            PcalStmtKind::Either { ors } => {
                for stmts in ors.iter() {
                    self.fix_stmts(stmts, context)?;
                }
                Ok(())
            }
            PcalStmtKind::LabelEither { clauses } => {
                for clause in clauses.iter() {
                    self.fix_stmts(&clause.unlab_or, context)?;
                    self.fix_labeled_stmts(&clause.lab_or, context)?;
                }
                Ok(())
            }
            other => Err(create_pcal_bug_error(&format!("Unexpected AST type{}", other.get_kind_name()))),
        }
    }

    fn fix_procedure(&mut self, procedure: &mut PcalProcedure) -> PcalResult<()> {
        let context = procedure.name.clone();
        for declaration in &mut procedure.decls {
            self.fix_var_decl(&mut declaration.var, &mut declaration.val, &context)?;
        }
        for param in &mut procedure.params {
            self.fix_var_decl(&mut param.var, &mut param.val, &context)?;
        }
        for statement in &procedure.body {
            self.fix_labeled_stmt(to_labeled_stmt(statement)?, &context)?;
        }
        let entry_index = find_procedure_index(self.table, &procedure.name) as i64;
        get_element(&self.table.procedures, entry_index)?;
        let entry_index = entry_index as usize;
        self.fix_labels(&procedure.plus_labels, &context);
        self.fix_labels(&procedure.minus_labels, &context);
        if let Some(initial_pc) = &self.table.procedures[entry_index].initial_pc {
            let renamed = use_this(self.table, PCAL_SYMBOL_LABEL, initial_pc, &context);
            self.table.procedures[entry_index].initial_pc = Some(renamed);
        }
        procedure.name = use_this(self.table, PCAL_SYMBOL_PROCEDURE, &procedure.name, "");
        self.table.procedures[entry_index].name = procedure.name.clone();
        Ok(())
    }

    fn fix_process(&mut self, process: &mut PcalProcess) -> PcalResult<()> {
        let context = process.name.clone();
        for declaration in &mut process.decls {
            self.fix_var_decl(&mut declaration.var, &mut declaration.val, &context)?;
        }
        for statement in &process.body {
            self.fix_labeled_stmt(to_labeled_stmt(statement)?, &context)?;
        }
        self.fix_labels(&process.plus_labels, &context);
        self.fix_labels(&process.minus_labels, &context);
        process.name = use_this(self.table, PCAL_SYMBOL_PROCESS, &process.name, "");
        Ok(())
    }

    fn fix_multiprocess(&mut self, procedures: &mut [PcalProcedure], processes: &mut [PcalProcess]) -> PcalResult<()> {
        for item in procedures.iter_mut() {
            self.fix_procedure(item)?;
        }
        let procedure_names: Vec<String> = procedures.iter().map(|procedure| procedure.name.clone()).collect();
        let mut is_called: Vec<Vec<bool>> = procedures
            .iter()
            .map(|procedure| {
                let called = procedure.procedures_called.borrow();
                procedure_names.iter().map(|name| called.contains(name)).collect()
            })
            .collect();
        for middle in 0..procedure_names.len() {
            for row in 0..is_called.len() {
                for end in 0..is_called[row].len() {
                    let is_path = is_called[row][end];
                    is_called[row][end] = is_path || (is_called[row][middle] && is_called[middle][end]);
                }
            }
        }
        for (index, procedure) in procedures.iter_mut().enumerate() {
            let called: Vec<String> = procedure_names
                .iter()
                .enumerate()
                .filter(|(callee_index, _name)| is_called[index][*callee_index])
                .map(|(_callee_index, name)| name.clone())
                .collect();
            procedure.procedures_called = Rc::new(std::cell::RefCell::new(called));
        }
        for process in processes.iter_mut() {
            self.fix_process(process)?;
            let called = Rc::clone(&process.procedures_called);
            let mut called_index = 0;
            while called_index < called.borrow().len() {
                let called_name = called.borrow()[called_index].clone();
                let Some(procedure_index) = procedure_names.iter().position(|name| *name == called_name) else {
                    self.log.push(format!("\nUnrecoverable error:\n -- Could not find procedure name `{called_name}'.\n"));
                    return Ok(());
                };
                for (callee_index, callee) in procedure_names.iter().enumerate() {
                    if is_called[procedure_index][callee_index] && !called.borrow().contains(callee) {
                        called.borrow_mut().push(callee.clone());
                    }
                }
                called_index += 1;
            }
        }
        Ok(())
    }
}

fn fix_pcal_ids(ast: &mut PcalAlgorithm, table: &mut PcalSymbolTable, log: &mut Vec<String>) -> PcalResult<()> {
    let mut fixer = PcalIdFixer { table, log };
    for declaration in &mut ast.decls {
        fixer.fix_var_decl(&mut declaration.var, &mut declaration.val, "")?;
    }
    match &mut ast.kind {
        PcalAlgorithmKind::Multiprocess { procs } => fixer.fix_multiprocess(&mut ast.prcds, procs),
        PcalAlgorithmKind::Uniprocess { body } => {
            for item in &mut ast.prcds {
                fixer.fix_procedure(item)?;
            }
            for statement in body.iter() {
                fixer.fix_labeled_stmt(to_labeled_stmt(statement)?, "")?;
            }
            Ok(())
        }
    }
}

fn create_string_token(string: &str) -> PcalTokenRef {
    create_pcal_token(string, 0, PCAL_TOKEN_STRING)
}

fn create_added_token(string: &str) -> PcalTokenRef {
    create_pcal_token(string, 0, PCAL_TOKEN_ADDED)
}

fn create_built_in_token(string: &str) -> PcalTokenRef {
    create_pcal_token(string, 0, PCAL_TOKEN_BUILTIN)
}

fn create_ident_token(string: &str) -> PcalTokenRef {
    create_pcal_token(string, 0, PCAL_TOKEN_IDENT)
}

fn tokens_to_expr(tokens: &[PcalTokenRef], spaces: i64) -> PcalExpr {
    let mut line: Vec<PcalTokenRef> = Vec::with_capacity(tokens.len());
    for token in tokens {
        let column = line.last().map_or(0, |previous| {
            let previous = previous.borrow();
            previous.column + get_pcal_token_width(&previous) + spaces
        });
        let token = token.borrow();
        line.push(create_pcal_token(&token.string, column, token.kind));
    }
    create_normalized_pcal_expr(vec![line])
}

fn prettify_stack_top_expr(expression: &PcalExpr) {
    let line_count = expression.tokens.len();
    for (line_index, line) in expression.tokens.iter().enumerate() {
        let mut column = if line_index == 0 || line_index == line_count - 1 { 1 } else { 6 };
        for token in line {
            let mut token = token.borrow_mut();
            token.column = column;
            column += get_pcal_token_width(&token);
            if token.kind != PCAL_TOKEN_BUILTIN {
                continue;
            }
            match token.string.as_str() {
                "|->" | "↦" => {
                    token.column = 16.max(token.column + 1);
                    column = token.column + 5;
                }
                "[" | "<<" => column += 1,
                "]" | ">>" => {
                    token.column += 1;
                    column += 1;
                }
                "\\o" => {
                    token.column += 1;
                    column += 2;
                }
                _ => {}
            }
        }
    }
}

fn create_single_assign(variable: &str, sub: PcalExpr, rhs: PcalExpr, line: i64, col: i64) -> PcalSingleAssign {
    PcalSingleAssign {
        base: create_pcal_base_at(line, col),
        lhs: PcalLhs { var: variable.to_string(), sub },
        rhs,
    }
}

fn create_assign(assigns: Vec<PcalSingleAssign>, line: i64, col: i64) -> PcalStmtRef {
    create_pcal_stmt(create_pcal_base_at(line, col), PcalStmtKind::Assign { ass: assigns })
}

fn make_assign(variable: &str, expression: PcalExpr, line: i64, col: i64) -> PcalStmtRef {
    create_assign(
        vec![create_single_assign(variable, create_normalized_pcal_expr(Vec::new()), expression, line, col)],
        line,
        col,
    )
}

fn is_true(expression: &PcalExpr) -> PcalResult<bool> {
    if expression.tokens.len() > 1 {
        return Ok(false);
    }
    let line = get_element(&expression.tokens, 0)?;
    if line.len() == 1 {
        return Ok(line[0].borrow().string == "TRUE");
    }
    if line.len() == 3 {
        return Ok(line[0].borrow().string == "(" && line[1].borrow().string == "TRUE" && line[2].borrow().string == ")");
    }
    Ok(false)
}

fn create_pc_check(label: &str) -> PcalStmtRef {
    create_pcal_stmt(
        create_pcal_base(),
        PcalStmtKind::When {
            exp: tokens_to_expr(
                &[create_added_token("pc"), create_built_in_token("="), create_string_token(label)],
                1,
            ),
        },
    )
}

// HACK: ProcedureEntry leaves iPC null for an empty procedure, which prints as "null".
fn create_pc_update(next: Option<&str>) -> PcalStmtRef {
    make_assign("pc", create_normalized_pcal_expr(vec![vec![create_string_token(next.unwrap_or("null"))]]), 0, 0)
}

fn get_stack_head_tokens(field: &str) -> Vec<PcalTokenRef> {
    vec![
        create_ident_token("Head"),
        create_built_in_token("("),
        create_added_token("stack"),
        create_built_in_token(")"),
        create_built_in_token("."),
        create_ident_token(field),
    ]
}

fn get_stack_tail_tokens() -> Vec<PcalTokenRef> {
    vec![
        create_ident_token("Tail"),
        create_built_in_token("("),
        create_added_token("stack"),
        create_built_in_token(")"),
    ]
}

fn create_stack_head_expr(field: &str) -> PcalExpr {
    create_normalized_pcal_expr(vec![get_stack_head_tokens(field)])
}

fn create_stack_push_expr(
    procedure: &str,
    pc_tokens: Vec<PcalTokenRef>,
    variables: &[&PcalPVarDecl],
    tail_tokens: Vec<PcalTokenRef>,
) -> PcalExpr {
    let mut tokens: Vec<Vec<PcalTokenRef>> = vec![
        vec![
            create_built_in_token("<<"),
            create_built_in_token("["),
            create_ident_token("procedure"),
            create_built_in_token("|->"),
            create_string_token(procedure),
            create_built_in_token(","),
        ],
        [vec![create_ident_token("pc"), create_built_in_token("|->")], pc_tokens].concat(),
    ];
    for variable in variables {
        tokens.last_mut().expect("stack push has a line").push(create_built_in_token(","));
        tokens.push(vec![
            create_ident_token(&variable.var),
            create_built_in_token("|->"),
            create_ident_token(&variable.var),
        ]);
    }
    let last = tokens.last_mut().expect("stack push has a line");
    last.push(create_built_in_token("]"));
    last.push(create_built_in_token(">>"));
    tokens.push(tail_tokens);
    let mut expression = create_pcal_expr(tokens);
    prettify_stack_top_expr(&expression);
    normalize_pcal_expr(&mut expression);
    expression
}

struct PcalCallSite<'a> {
    base: PcalBase,
    to: &'a str,
    args: &'a [PcalExpr],
}

struct PcalExplodedStmts {
    labeled_stmts: Vec<PcalStmtRef>,
    needs_goto: bool,
}

struct PcalExploder<'a> {
    ast: &'a PcalAlgorithm,
    table: &'a PcalSymbolTable,
    should_omit_pc: bool,
    current_procedure: Option<String>,
}

impl PcalExploder<'_> {
    fn get_entry_params(&self, entry: &PcalProcedureEntry) -> &[PcalPVarDecl] {
        &self.ast.prcds[entry.procedure_index].params
    }

    fn get_entry_decls(&self, entry: &PcalProcedureEntry) -> &[PcalPVarDecl] {
        &self.ast.prcds[entry.procedure_index].decls
    }

    fn create_call_stmts(
        &self,
        assign: PcalStmtRef,
        entry: &PcalProcedureEntry,
        call: &PcalCallSite,
    ) -> PcalResult<Vec<PcalStmtRef>> {
        let params = self.get_entry_params(entry);
        if params.len() != call.args.len() {
            return Err(create_pcal_node_error(
                format!("Procedure {} called with wrong number of arguments", call.to),
                &call.base,
            ));
        }
        if let PcalStmtKind::Assign { ass } = &mut assign.borrow_mut().kind {
            for (index, param) in params.iter().enumerate() {
                ass.push(create_single_assign(
                    &param.var,
                    create_normalized_pcal_expr(Vec::new()),
                    call.args[index].clone(),
                    call.base.line,
                    call.base.col,
                ));
            }
        }
        let mut result = vec![assign];
        for declaration in self.get_entry_decls(entry) {
            result.push(make_assign(&declaration.var, declaration.val.clone(), call.base.line, call.base.col));
        }
        result.push(create_pc_update(entry.initial_pc.as_deref()));
        Ok(result)
    }

    fn explode_call(&self, call: &PcalCallSite, next: &str) -> PcalResult<Vec<PcalStmtRef>> {
        let procedure_index = find_procedure_index(self.table, call.to);
        if procedure_index == self.table.procedures.len() {
            return Err(create_pcal_node_error(format!("Call of non-existent procedure {}", call.to), &call.base));
        }
        let entry = &self.table.procedures[procedure_index];
        let variables: Vec<&PcalPVarDecl> =
            self.get_entry_decls(entry).iter().chain(self.get_entry_params(entry)).collect();
        let stack_push = create_stack_push_expr(
            call.to,
            vec![create_string_token(next)],
            &variables,
            vec![create_built_in_token("\\o"), create_added_token("stack")],
        );
        self.create_call_stmts(make_assign("stack", stack_push, call.base.line, call.base.col), entry, call)
    }

    fn explode_return(&self, inner_statement: &PcalStmtRef) -> PcalResult<Vec<PcalStmtRef>> {
        let mut node = inner_statement.borrow_mut();
        let node = &mut *node;
        let PcalStmtKind::Return { from } = &mut node.kind else { unreachable!("return statement expected") };
        if from.is_none() {
            from.clone_from(&self.current_procedure);
        }
        let Some(from) = from.as_ref() else {
            return Err(create_pcal_node_error("`return' statement not in procedure", &node.base));
        };
        let procedure_index = find_procedure_index(self.table, from);
        if procedure_index >= self.table.procedures.len() {
            return Err(create_pcal_node_error("Error in procedure (perhaps name used elsewhere)", &node.base));
        }
        let entry = &self.table.procedures[procedure_index];
        let line = node.base.line;
        let col = node.base.col;
        let restore = |variable: &str, rhs: PcalExpr| {
            create_assign(vec![create_single_assign(variable, create_pcal_expr(Vec::new()), rhs, line, col)], line, col)
        };
        let mut result = vec![restore("pc", create_stack_head_expr("pc"))];
        for declaration in self.get_entry_decls(entry) {
            result.push(restore(&declaration.var, create_stack_head_expr(&declaration.var)));
        }
        for param in self.get_entry_params(entry) {
            result.push(restore(&param.var, create_stack_head_expr(&param.var)));
        }
        result.push(restore("stack", create_normalized_pcal_expr(vec![get_stack_tail_tokens()])));
        Ok(result)
    }

    fn explode_call_return(&self, inner_statement: &PcalStmtRef) -> PcalResult<Vec<PcalStmtRef>> {
        let node = inner_statement.borrow();
        let PcalStmtKind::CallReturn { from, to, args } = &node.kind else { unreachable!("call-return expected") };
        let Some(from) = from else {
            return Err(create_pcal_error(format!(
                "`return' statement following `call' at {} not in a procedure",
                get_pcal_location(&node.base)
            )));
        };
        let from_entry = get_element(&self.table.procedures, find_procedure_index(self.table, from) as i64)?;
        let to_index = find_procedure_index(self.table, to);
        if to_index == self.table.procedures.len() {
            return Err(create_pcal_node_error(format!("Call of non-existent procedure {to}"), &node.base));
        }
        let to_entry = &self.table.procedures[to_index];
        let line = node.base.line;
        let col = node.base.col;
        let mut ass = Vec::new();
        if from != to {
            for declaration in self.get_entry_decls(from_entry) {
                ass.push(create_single_assign(
                    &declaration.var,
                    create_pcal_expr(Vec::new()),
                    create_stack_head_expr(&declaration.var),
                    line,
                    col,
                ));
            }
            let variables: Vec<&PcalPVarDecl> =
                self.get_entry_decls(to_entry).iter().chain(self.get_entry_params(to_entry)).collect();
            let stack_push = create_stack_push_expr(
                to,
                get_stack_head_tokens("pc"),
                &variables,
                [vec![create_built_in_token("\\o")], get_stack_tail_tokens()].concat(),
            );
            ass.push(create_single_assign("stack", create_normalized_pcal_expr(Vec::new()), stack_push, line, col));
        }
        let assign = create_assign(ass, line, col);
        self.create_call_stmts(assign, to_entry, &PcalCallSite { base: node.base.clone(), to, args })
    }

    fn copy_and_explode_last_stmt(&mut self, stmts: &mut Vec<PcalStmtRef>, next: &str) -> PcalResult<PcalExplodedStmts> {
        let Some(last) = stmts.last().cloned() else {
            return Ok(PcalExplodedStmts { labeled_stmts: Vec::new(), needs_goto: !self.should_omit_pc });
        };
        let mut result = PcalExplodedStmts { labeled_stmts: Vec::new(), needs_goto: false };
        let kind_name = last.borrow().kind.get_kind_name();
        match kind_name {
            "LabelIf" | "LabelEither" => {
                let (stmt, labeled_stmts) = if kind_name == "LabelIf" {
                    self.explode_label_if(&last, next)?
                } else {
                    self.explode_label_either(&last, next)?
                };
                stmts.pop();
                stmts.push(stmt);
                result.labeled_stmts = labeled_stmts;
            }
            "Goto" => {
                stmts.pop();
                let PcalStmtKind::Goto { to } = &last.borrow().kind else { unreachable!("goto expected") };
                stmts.push(create_pc_update(Some(to)));
            }
            "Call" => {
                stmts.pop();
                let node = last.borrow();
                let PcalStmtKind::Call { to, args, .. } = &node.kind else { unreachable!("call expected") };
                stmts.extend(self.explode_call(&PcalCallSite { base: node.base.clone(), to, args }, next)?);
            }
            "Return" => {
                stmts.pop();
                stmts.extend(self.explode_return(&last)?);
            }
            "CallReturn" => {
                stmts.pop();
                stmts.extend(self.explode_call_return(&last)?);
            }
            "CallGoto" => {
                stmts.pop();
                let node = last.borrow();
                let PcalStmtKind::CallGoto { after, to, args } = &node.kind else { unreachable!("call-goto expected") };
                let call = PcalCallSite { base: create_pcal_base_at(node.base.line, node.base.col), to, args };
                stmts.extend(self.explode_call(&call, after)?);
            }
            "If" => {
                let mut node = last.borrow_mut();
                let PcalStmtKind::If { then_stmts, else_stmts, .. } = &mut node.kind else { unreachable!("if expected") };
                let exploded_then = self.copy_and_explode_last_stmt(then_stmts, next)?;
                let exploded_else = self.copy_and_explode_last_stmt(else_stmts, next)?;
                result.labeled_stmts.extend(exploded_then.labeled_stmts);
                result.labeled_stmts.extend(exploded_else.labeled_stmts);
                if !self.should_omit_pc {
                    result.needs_goto = exploded_then.needs_goto && exploded_else.needs_goto;
                    if !result.needs_goto {
                        if exploded_then.needs_goto {
                            then_stmts.push(create_pc_update(Some(next)));
                        }
                        if exploded_else.needs_goto {
                            else_stmts.push(create_pc_update(Some(next)));
                        }
                    }
                }
            }
            "Either" => {
                let mut node = last.borrow_mut();
                let PcalStmtKind::Either { ors } = &mut node.kind else { unreachable!("either expected") };
                let mut exploded_ors = Vec::with_capacity(ors.len());
                for or_stmts in ors.iter_mut() {
                    let exploded = self.copy_and_explode_last_stmt(or_stmts, next)?;
                    result.labeled_stmts.extend(exploded.labeled_stmts);
                    exploded_ors.push(exploded.needs_goto);
                }
                result.needs_goto = exploded_ors.iter().all(|needs_goto| *needs_goto);
                if !self.should_omit_pc && !result.needs_goto {
                    for (index, needs_goto) in exploded_ors.iter().enumerate() {
                        if *needs_goto {
                            ors[index].push(create_pc_update(Some(next)));
                        }
                    }
                }
            }
            "With" => {
                let mut node = last.borrow_mut();
                let PcalStmtKind::With { do_stmts, .. } = &mut node.kind else { unreachable!("with expected") };
                let exploded = self.copy_and_explode_last_stmt(do_stmts, next)?;
                result.labeled_stmts.extend(exploded.labeled_stmts);
                result.needs_goto = exploded.needs_goto;
            }
            _ => result.needs_goto = true,
        }
        if self.should_omit_pc {
            result.needs_goto = false;
        }
        Ok(result)
    }

    fn copy_and_explode_last_stmt_with_goto(
        &mut self,
        stmts: &mut Vec<PcalStmtRef>,
        next: &str,
    ) -> PcalResult<PcalExplodedStmts> {
        let exploded = self.copy_and_explode_last_stmt(stmts, next)?;
        if exploded.needs_goto {
            stmts.push(create_pc_update(Some(next)));
        }
        Ok(exploded)
    }

    fn explode_labeled_stmt(&mut self, labeled_stmt: &PcalStmtRef, next: &str) -> PcalResult<Vec<PcalStmtRef>> {
        let node = labeled_stmt.borrow();
        let PcalStmtKind::LabeledStmt { label, stmts } = &node.kind else { unreachable!("labeled statement expected") };
        if let Some(first) = stmts.first() {
            if matches!(first.borrow().kind, PcalStmtKind::While { .. }) {
                return self.explode_while(&node.base, label, stmts, first, next);
            }
        }
        let mut exploded_stmts = stmts.clone();
        let exploded = self.copy_and_explode_last_stmt_with_goto(&mut exploded_stmts, next)?;
        let mut result = Vec::new();
        if !self.should_omit_pc {
            exploded_stmts.insert(0, create_pc_check(label));
            result.push(create_pcal_stmt(
                create_pcal_base_at(node.base.line, node.base.col),
                PcalStmtKind::LabeledStmt { label: label.clone(), stmts: exploded_stmts },
            ));
        }
        result.extend(exploded.labeled_stmts);
        Ok(result)
    }

    fn explode_labeled_stmt_seq(&mut self, seq: &[PcalStmtRef], next: &str) -> PcalResult<Vec<PcalStmtRef>> {
        let mut result = Vec::new();
        for (index, labeled_stmt) in seq.iter().enumerate() {
            let labeled_next = if index < seq.len() - 1 { get_labeled_label(&seq[index + 1]) } else { next.to_string() };
            result.extend(self.explode_labeled_stmt(labeled_stmt, &labeled_next)?);
        }
        Ok(result)
    }

    fn explode_while(
        &mut self,
        labeled_base: &PcalBase,
        label: &str,
        labeled_stmts: &[PcalStmtRef],
        loop_stmt: &PcalStmtRef,
        next: &str,
    ) -> PcalResult<Vec<PcalStmtRef>> {
        let loop_node = loop_stmt.borrow();
        let PcalStmtKind::While { test, unlab_do, lab_do } = &loop_node.kind else { unreachable!("while expected") };
        let unlab_do_next = lab_do.first().map_or_else(|| label.to_string(), get_labeled_label);
        let mut body_stmts = unlab_do.clone();
        let exploded_body = self.copy_and_explode_last_stmt_with_goto(&mut body_stmts, &unlab_do_next)?;
        let mut rest_stmts = labeled_stmts[1..].to_vec();
        let exploded_rest = self.copy_and_explode_last_stmt_with_goto(&mut rest_stmts, next)?;
        let is_forever = is_true(test)?;
        let loop_stmts = if is_forever {
            body_stmts
        } else {
            vec![create_pcal_stmt(
                create_pcal_base(),
                PcalStmtKind::If { test: test.clone(), then_stmts: body_stmts, else_stmts: rest_stmts },
            )]
        };
        let mut new_stmts = if self.should_omit_pc { Vec::new() } else { vec![create_pc_check(label)] };
        new_stmts.extend(loop_stmts);
        let new_labeled_stmt = create_pcal_stmt(
            create_pcal_base_at(labeled_base.line, labeled_base.col),
            PcalStmtKind::LabeledStmt { label: label.to_string(), stmts: new_stmts },
        );
        let mut result = vec![new_labeled_stmt];
        result.extend(self.explode_labeled_stmt_seq(lab_do, label)?);
        result.extend(exploded_body.labeled_stmts);
        if !is_forever {
            result.extend(exploded_rest.labeled_stmts);
        }
        Ok(result)
    }

    fn explode_unlabeled_part(
        &mut self,
        unlabeled: &mut Vec<PcalStmtRef>,
        next: &str,
    ) -> PcalResult<(Vec<PcalStmtRef>, PcalExplodedStmts)> {
        if unlabeled.is_empty() {
            let mut fresh = Vec::new();
            let exploded = self.copy_and_explode_last_stmt_with_goto(&mut fresh, next)?;
            return Ok((fresh, exploded));
        }
        let exploded = self.copy_and_explode_last_stmt_with_goto(unlabeled, next)?;
        Ok((unlabeled.clone(), exploded))
    }

    fn explode_label_if(&mut self, statement: &PcalStmtRef, next: &str) -> PcalResult<(PcalStmtRef, Vec<PcalStmtRef>)> {
        let mut node = statement.borrow_mut();
        let node = &mut *node;
        let PcalStmtKind::LabelIf { test, unlab_then, lab_then, unlab_else, lab_else } = &mut node.kind else {
            unreachable!("labeled if expected")
        };
        let then_next = lab_then.first().map_or_else(|| next.to_string(), get_labeled_label);
        let (then_stmts, exploded_then) = self.explode_unlabeled_part(unlab_then, &then_next)?;
        let else_next = lab_else.first().map_or_else(|| next.to_string(), get_labeled_label);
        let (else_stmts, exploded_else) = self.explode_unlabeled_part(unlab_else, &else_next)?;
        let mut labeled_stmts = self.explode_labeled_stmt_seq(lab_then, next)?;
        labeled_stmts.extend(self.explode_labeled_stmt_seq(lab_else, next)?);
        labeled_stmts.extend(exploded_then.labeled_stmts);
        labeled_stmts.extend(exploded_else.labeled_stmts);
        let new_if = create_pcal_stmt(
            create_pcal_base_at(node.base.line, node.base.col),
            PcalStmtKind::If { test: test.clone(), then_stmts, else_stmts },
        );
        Ok((new_if, labeled_stmts))
    }

    fn explode_label_either(&mut self, statement: &PcalStmtRef, next: &str) -> PcalResult<(PcalStmtRef, Vec<PcalStmtRef>)> {
        let mut node = statement.borrow_mut();
        let node = &mut *node;
        let PcalStmtKind::LabelEither { clauses } = &mut node.kind else { unreachable!("labeled either expected") };
        let mut ors = Vec::with_capacity(clauses.len());
        let mut labeled_stmts = Vec::new();
        for clause in clauses.iter_mut() {
            let clause_next = clause.lab_or.first().map_or_else(|| next.to_string(), get_labeled_label);
            let (or_stmts, exploded) = self.explode_unlabeled_part(&mut clause.unlab_or, &clause_next)?;
            ors.push(or_stmts);
            labeled_stmts.extend(exploded.labeled_stmts);
            labeled_stmts.extend(self.explode_labeled_stmt_seq(&clause.lab_or, next)?);
        }
        let new_either = create_pcal_stmt(create_pcal_base_at(node.base.line, node.base.col), PcalStmtKind::Either { ors });
        Ok((new_either, labeled_stmts))
    }

    fn explode_body(&mut self, body: &[PcalStmtRef], next: &str) -> PcalResult<Vec<PcalStmtRef>> {
        for statement in body {
            to_labeled_stmt(statement)?;
        }
        self.explode_labeled_stmt_seq(body, next)
    }

    fn explode_procedure(&mut self, procedure: &PcalProcedure) -> PcalResult<PcalProcedure> {
        self.current_procedure = Some(procedure.name.clone());
        let body = self.explode_body(&procedure.body, &use_this(self.table, PCAL_SYMBOL_LABEL, "Error", ""))?;
        self.current_procedure = None;
        Ok(PcalProcedure {
            base: create_pcal_base_at(procedure.base.line, procedure.base.col),
            name: procedure.name.clone(),
            minus_labels: create_pcal_names(),
            plus_labels: create_pcal_names(),
            procedures_called: create_pcal_names(),
            params: procedure.params.clone(),
            decls: procedure.decls.clone(),
            body,
        })
    }

    fn explode_process(&mut self, process: &PcalProcess) -> PcalResult<PcalProcess> {
        Ok(PcalProcess {
            base: create_pcal_base_at(process.base.line, process.base.col),
            name: process.name.clone(),
            fairness: 0,
            minus_labels: create_pcal_names(),
            plus_labels: create_pcal_names(),
            procedures_called: create_pcal_names(),
            is_eq: process.is_eq,
            id: process.id.clone(),
            decls: process.decls.clone(),
            body: self.explode_body(&process.body, "Done")?,
        })
    }
}

fn explode_pcal_algorithm(ast: &PcalAlgorithm, table: &PcalSymbolTable, should_omit_pc: bool) -> PcalResult<PcalAlgorithm> {
    let mut exploder = PcalExploder { ast, table, should_omit_pc, current_procedure: None };
    let prcds = ast.prcds.iter().map(|procedure| exploder.explode_procedure(procedure)).collect::<PcalResult<_>>()?;
    let kind = match &ast.kind {
        PcalAlgorithmKind::Uniprocess { body } => {
            PcalAlgorithmKind::Uniprocess { body: exploder.explode_body(body, "Done")? }
        }
        PcalAlgorithmKind::Multiprocess { procs } => PcalAlgorithmKind::Multiprocess {
            procs: procs.iter().map(|process| exploder.explode_process(process)).collect::<PcalResult<_>>()?,
        },
    };
    Ok(PcalAlgorithm {
        base: create_pcal_base_at(ast.base.line, ast.base.col),
        name: ast.name.clone(),
        decls: ast.decls.clone(),
        defs: ast.defs.clone(),
        prcds,
        kind,
    })
}

struct PcalTlaGenChecker {
    vars: Vec<String>,
}

impl PcalTlaGenChecker {
    fn set_changed(&self, changed: &mut [i64], variable: &str) -> i64 {
        let Some(index) = self.vars.iter().position(|name| name == variable) else { return 0 };
        changed[index] += 1;
        changed[index]
    }

    fn merge_changed(changed: &mut [i64], other: &[i64]) {
        for (index, count) in other.iter().enumerate() {
            changed[index] = changed[index].max(*count);
        }
    }

    fn check_assign(&self, assign: &PcalStmtRef, changed: &mut [i64]) -> PcalResult<()> {
        let mut this_changed = changed.to_vec();
        let mut node = assign.borrow_mut();
        let node = &mut *node;
        let PcalStmtKind::Assign { ass } = &mut node.kind else { unreachable!("assignment expected") };
        ass.sort_by(|left, right| left.lhs.var.encode_utf16().cmp(right.lhs.var.encode_utf16()));
        let mut variables: Vec<&str> = Vec::new();
        for single in ass.iter() {
            if !variables.contains(&single.lhs.var.as_str()) {
                variables.push(&single.lhs.var);
            }
        }
        for variable in variables {
            let group: Vec<&PcalSingleAssign> = ass.iter().filter(|single| single.lhs.var == variable).collect();
            if !self.vars.iter().any(|name| name == variable) {
                return Err(create_pcal_node_error(format!("Assignment to undeclared variable {variable}"), &group[0].base));
            }
            let has_assignment_with_no_subscript = group.iter().any(|single| single.lhs.sub.tokens.is_empty());
            if self.set_changed(&mut this_changed, variable) > 1 || (group.len() > 1 && has_assignment_with_no_subscript) {
                return Err(create_pcal_node_error(format!("Multiple assignment to {variable}"), &node.base));
            }
        }
        Self::merge_changed(changed, &this_changed);
        Ok(())
    }

    fn check_stmt(&self, statement: &PcalStmtRef, changed: &mut [i64]) -> PcalResult<()> {
        let kind_name = statement.borrow().kind.get_kind_name();
        match kind_name {
            "Assign" => self.check_assign(statement, changed),
            "If" => {
                let node = statement.borrow();
                let PcalStmtKind::If { then_stmts, else_stmts, .. } = &node.kind else { unreachable!("if expected") };
                let mut then_changed = changed.to_vec();
                let mut else_changed = changed.to_vec();
                for inner_stmt in then_stmts {
                    self.check_stmt(inner_stmt, &mut then_changed)?;
                }
                for inner_stmt in else_stmts {
                    self.check_stmt(inner_stmt, &mut else_changed)?;
                }
                Self::merge_changed(changed, &then_changed);
                Self::merge_changed(changed, &else_changed);
                Ok(())
            }
            "Either" => {
                let node = statement.borrow();
                let PcalStmtKind::Either { ors } = &node.kind else { unreachable!("either expected") };
                let mut all_changed = changed.to_vec();
                for or_stmts in ors {
                    let mut or_changed = changed.to_vec();
                    for inner_stmt in or_stmts {
                        self.check_stmt(inner_stmt, &mut or_changed)?;
                    }
                    Self::merge_changed(&mut all_changed, &or_changed);
                }
                Self::merge_changed(changed, &all_changed);
                Ok(())
            }
            "With" => {
                let node = statement.borrow();
                let PcalStmtKind::With { do_stmts, .. } = &node.kind else { unreachable!("with expected") };
                for inner_stmt in do_stmts {
                    self.check_stmt(inner_stmt, changed)?;
                }
                Ok(())
            }
            "When" | "PrintS" | "Assert" | "Skip" => Ok(()),
            other => Err(create_pcal_bug_error(&format!("Unexpected AST type {other}"))),
        }
    }

    fn check_body(&self, body: &[PcalStmtRef]) -> PcalResult<()> {
        for statement in body {
            let mut changed = vec![0; self.vars.len()];
            let stmts = match &to_labeled_stmt(statement)?.borrow().kind {
                PcalStmtKind::LabeledStmt { stmts, .. } => stmts.clone(),
                _ => unreachable!("labeled statement expected"),
            };
            for inner_stmt in &stmts {
                self.check_stmt(inner_stmt, &mut changed)?;
            }
        }
        Ok(())
    }
}

fn check_pcal_tla_gen(exploded_ast: &PcalAlgorithm, should_omit_pc: bool) -> PcalResult<()> {
    let mut vars: Vec<String> = if should_omit_pc { Vec::new() } else { vec!["pc".to_string()] };
    vars.extend(exploded_ast.decls.iter().map(|declaration| declaration.var.clone()));
    if !exploded_ast.prcds.is_empty() {
        vars.push("stack".to_string());
    }
    for procedure in &exploded_ast.prcds {
        vars.extend(procedure.params.iter().map(|param| param.var.clone()));
        vars.extend(procedure.decls.iter().map(|declaration| declaration.var.clone()));
    }
    if let PcalAlgorithmKind::Multiprocess { procs } = &exploded_ast.kind {
        for process in procs {
            vars.extend(process.decls.iter().map(|declaration| declaration.var.clone()));
        }
    }
    if vars.is_empty() {
        return Err(create_pcal_error("The algorithm has no variables."));
    }
    let checker = PcalTlaGenChecker { vars };
    for procedure in &exploded_ast.prcds {
        checker.check_body(&procedure.body)?;
    }
    match &exploded_ast.kind {
        PcalAlgorithmKind::Uniprocess { body } => checker.check_body(body),
        PcalAlgorithmKind::Multiprocess { procs } => {
            for process in procs {
                checker.check_body(&process.body)?;
            }
            Ok(())
        }
    }
}

pub(super) fn translate_pcal_algorithm(parsed: &mut PcalParseResult, log: &mut Vec<String>) -> PcalResult<()> {
    let ast = &mut parsed.ast;
    let mut table = create_pcal_symbol_table(ast)?;
    if disambiguate_pcal_symbols(&mut table) {
        log.push("Warning: symbols were renamed.".to_string());
    }
    fix_pcal_ids(ast, &mut table, log)?;
    check_pcal_tla_gen(&explode_pcal_algorithm(ast, &table, parsed.should_omit_pc)?, parsed.should_omit_pc)?;
    if parsed.has_default_initialization {
        check_for_default_init_value(&table)?;
    }
    Ok(())
}
