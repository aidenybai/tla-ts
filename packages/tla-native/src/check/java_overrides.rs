use super::errors::{unsupported, CheckResult};

pub struct JavaMethod {
    pub name: String,
    pub arity: usize,
    pub signature: String,
}

const CLASS_MAGIC: u32 = 0xcafe_babe;
const ACCESS_PUBLIC: u16 = 0x0001;
const ACCESS_STATIC: u16 = 0x0008;

const POOL_UTF8: u8 = 1;
const POOL_INTEGER: u8 = 3;
const POOL_FLOAT: u8 = 4;
const POOL_LONG: u8 = 5;
const POOL_DOUBLE: u8 = 6;
const POOL_CLASS: u8 = 7;
const POOL_STRING: u8 = 8;
const POOL_METHOD_HANDLE: u8 = 15;
const POOL_METHOD_TYPE: u8 = 16;
const POOL_MODULE: u8 = 19;
const POOL_PACKAGE: u8 = 20;

const PRIMITIVE_TYPES: [(u8, &str); 9] = [
    (b'B', "byte"),
    (b'C', "char"),
    (b'D', "double"),
    (b'F', "float"),
    (b'I', "int"),
    (b'J', "long"),
    (b'S', "short"),
    (b'Z', "boolean"),
    (b'V', "void"),
];

const METHOD_MODIFIERS: [(u16, &str); 9] = [
    (0x0001, "public"),
    (0x0004, "protected"),
    (0x0002, "private"),
    (0x0400, "abstract"),
    (0x0008, "static"),
    (0x0010, "final"),
    (0x0020, "synchronized"),
    (0x0100, "native"),
    (0x0800, "strictfp"),
];

#[derive(Clone, Default)]
struct PoolEntry {
    text: String,
    first: usize,
}

struct Reader<'a> {
    bytes: &'a [u8],
    offset: usize,
}

impl<'a> Reader<'a> {
    fn read_bytes(&mut self, length: usize) -> CheckResult<&'a [u8]> {
        let bytes = self.bytes.get(self.offset..self.offset + length).ok_or_else(|| unsupported("a truncated Java class file"))?;
        self.offset += length;
        Ok(bytes)
    }

    fn read_u8(&mut self) -> CheckResult<u8> {
        Ok(self.read_bytes(1)?[0])
    }

    fn read_u16(&mut self) -> CheckResult<u16> {
        let bytes = self.read_bytes(2)?;
        Ok(u16::from_be_bytes([bytes[0], bytes[1]]))
    }

    fn read_u32(&mut self) -> CheckResult<u32> {
        let bytes = self.read_bytes(4)?;
        Ok(u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]))
    }
}

fn get_type_names(descriptor: &str) -> CheckResult<Vec<String>> {
    let bytes = descriptor.as_bytes();
    let mut names = vec![];
    let mut index = 0;
    while index < bytes.len() {
        let dimensions = bytes[index..].iter().take_while(|byte| **byte == b'[').count();
        index += dimensions;
        let name = if bytes.get(index) == Some(&b'L') {
            let length = descriptor[index..].find(';').ok_or_else(|| unsupported("a malformed Java method descriptor"))?;
            let name = descriptor[index + 1..index + length].replace('/', ".");
            index += length + 1;
            name
        } else {
            let primitive = PRIMITIVE_TYPES
                .iter()
                .find(|entry| Some(&entry.0) == bytes.get(index))
                .ok_or_else(|| unsupported("a malformed Java method descriptor"))?;
            index += 1;
            primitive.1.to_string()
        };
        names.push(format!("{name}{}", "[]".repeat(dimensions)));
    }
    Ok(names)
}

fn get_pool_text(pool: &[PoolEntry], index: usize) -> CheckResult<&str> {
    pool.get(index).map(|entry| &*entry.text).ok_or_else(|| unsupported("a malformed Java class file"))
}

fn get_java_class_name(pool: &[PoolEntry], index: usize) -> CheckResult<String> {
    let first = pool.get(index).ok_or_else(|| unsupported("a malformed Java class file"))?.first;
    Ok(get_pool_text(pool, first)?.replace('/', "."))
}

pub fn read_class_file(bytes: &[u8]) -> CheckResult<Vec<JavaMethod>> {
    let mut reader = Reader { bytes, offset: 0 };
    if reader.read_u32()? != CLASS_MAGIC {
        return Err(unsupported("TLC's error for a module override that is not a class file"));
    }
    reader.read_u16()?;
    reader.read_u16()?;
    let pool_size = reader.read_u16()? as usize;
    let mut pool = vec![PoolEntry::default(); pool_size.max(1)];
    let mut index = 1;
    while index < pool_size {
        let tag = reader.read_u8()?;
        let entry = &mut pool[index];
        match tag {
            POOL_UTF8 => {
                let length = reader.read_u16()? as usize;
                entry.text = String::from_utf8_lossy(reader.read_bytes(length)?).into_owned();
            }
            POOL_INTEGER | POOL_FLOAT => {
                reader.read_u32()?;
            }
            POOL_LONG | POOL_DOUBLE => {
                reader.read_bytes(8)?;
                index += 1;
            }
            POOL_CLASS | POOL_STRING | POOL_METHOD_TYPE | POOL_MODULE | POOL_PACKAGE => entry.first = reader.read_u16()? as usize,
            POOL_METHOD_HANDLE => {
                reader.read_u8()?;
                entry.first = reader.read_u16()? as usize;
            }
            _ => {
                entry.first = reader.read_u16()? as usize;
                reader.read_u16()?;
            }
        }
        index += 1;
    }
    reader.read_u16()?;
    let class_name = get_java_class_name(&pool, reader.read_u16()? as usize)?;
    reader.read_u16()?;
    let interfaces = reader.read_u16()? as usize;
    reader.read_bytes(interfaces * 2)?;
    for _field in 0..reader.read_u16()? {
        reader.read_bytes(6)?;
        for _attribute in 0..reader.read_u16()? {
            reader.read_u16()?;
            let length = reader.read_u32()? as usize;
            reader.read_bytes(length)?;
        }
    }
    let mut methods = vec![];
    for _method in 0..reader.read_u16()? {
        let access = reader.read_u16()?;
        let name = get_pool_text(&pool, reader.read_u16()? as usize)?.to_string();
        let descriptor = get_pool_text(&pool, reader.read_u16()? as usize)?.to_string();
        let parameters_end = descriptor.find(')').ok_or_else(|| unsupported("a malformed Java method descriptor"))?;
        let parameters = get_type_names(&descriptor[1..parameters_end])?;
        let mut attributes = vec![];
        for _attribute in 0..reader.read_u16()? {
            let attribute_name = get_pool_text(&pool, reader.read_u16()? as usize)?.to_string();
            let length = reader.read_u32()? as usize;
            attributes.push((attribute_name, reader.read_bytes(length)?));
        }
        let is_override = access & ACCESS_PUBLIC != 0 && access & ACCESS_STATIC != 0;
        if !is_override {
            continue;
        }
        let mut exceptions = vec![];
        if let Some(attribute) = attributes.iter().find(|attribute| attribute.0 == "Exceptions") {
            let mut thrown = Reader { bytes: attribute.1, offset: 0 };
            for _exception in 0..thrown.read_u16()? {
                exceptions.push(get_java_class_name(&pool, thrown.read_u16()? as usize)?);
            }
        }
        let modifiers: Vec<&str> =
            METHOD_MODIFIERS.iter().filter(|entry| access & entry.0 != 0).map(|entry| entry.1).collect();
        let return_type = get_type_names(&descriptor[parameters_end + 1..])?.into_iter().next().unwrap_or_default();
        let throws_clause = if exceptions.is_empty() { String::new() } else { format!(" throws {}", exceptions.join(",")) };
        methods.push(JavaMethod {
            arity: parameters.len(),
            signature: format!("{} {return_type} {class_name}.{name}({}){throws_clause}", modifiers.join(" "), parameters.join(",")),
            name,
        });
    }
    Ok(methods)
}
