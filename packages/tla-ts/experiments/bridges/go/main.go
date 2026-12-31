// Experiment: typescript-go's checker behind the same C ABI as the bun_sema bridge.
package main

/*
#include <stdint.h>
#include <stddef.h>
*/
import "C"

import (
	"context"
	"fmt"
	"math"
	"os"
	"strings"
	"sync"
	"unicode/utf8"
	"unsafe"

	"github.com/microsoft/TypeScript/tsc/internal/ast"
	"github.com/microsoft/TypeScript/tsc/internal/bundled"
	"github.com/microsoft/TypeScript/tsc/internal/checker"
	"github.com/microsoft/TypeScript/tsc/internal/compiler"
	"github.com/microsoft/TypeScript/tsc/internal/jsnum"
	"github.com/microsoft/TypeScript/tsc/internal/scanner"
	"github.com/microsoft/TypeScript/tsc/internal/tsoptions"
	"github.com/microsoft/TypeScript/tsc/internal/tspath"
	"github.com/microsoft/TypeScript/tsc/internal/vfs/osvfs"
)

type key struct {
	start int
	kind  ast.Kind
}

type bridge struct {
	program    *compiler.Program
	c          *checker.Checker
	done       func()
	files      []*ast.SourceFile
	fileIDs    map[*ast.SourceFile]uint32
	index      map[uint32]map[key][]*ast.Node
	offsets    map[uint32][]uint32
	nodes      []*ast.Node
	nodeIDs    map[*ast.Node]uint32
	symbols    []*ast.Symbol
	symbolIDs  map[*ast.Symbol]uint32
	types      []*checker.Type
	typeIDs    map[*checker.Type]uint32
	signatures []*checker.Signature
	sigIDs     map[*checker.Signature]uint32
	out        unsafe.Pointer
	capacity   int
}

var (
	lock    sync.Mutex
	bridges []*bridge
)

func main() {}

func idOf[T comparable](value T, ids map[T]uint32, all *[]T) uint32 {
	if id, ok := ids[value]; ok {
		return id
	}
	id := uint32(len(*all))
	ids[value] = id
	*all = append(*all, value)
	return id
}

func (b *bridge) node(n *ast.Node) uint32 { return idOf(n, b.nodeIDs, &b.nodes) }
func (b *bridge) ty(t *checker.Type) int64 {
	if t == nil {
		return -1
	}
	return int64(idOf(t, b.typeIDs, &b.types))
}
func (b *bridge) symbol(s *ast.Symbol) int64 {
	if s == nil {
		return -1
	}
	return int64(idOf(s, b.symbolIDs, &b.symbols))
}
func (b *bridge) signature(s *checker.Signature) int64 {
	if s == nil {
		return -1
	}
	return int64(idOf(s, b.sigIDs, &b.signatures))
}
func (b *bridge) words() []uint32 { return unsafe.Slice((*uint32)(b.out), b.capacity/4) }
func (b *bridge) text(at int, value string) int64 {
	copy(unsafe.Slice((*byte)(b.out), b.capacity)[at:], value)
	return int64(len(value))
}

// units maps UTF-16 units to bytes, or is nil for an ASCII file.
func (b *bridge) units(file uint32) []uint32 {
	if units, ok := b.offsets[file]; ok {
		return units
	}
	text := b.files[file].Text()
	var units []uint32
	for i := 0; i < len(text); i++ {
		if text[i] >= utf8.RuneSelf {
			units = make([]uint32, 0, len(text)+1)
			break
		}
	}
	if units != nil {
		for at, r := range text {
			units = append(units, uint32(at))
			if r > 0xFFFF {
				units = append(units, uint32(at))
			}
		}
		units = append(units, uint32(len(text)))
	}
	b.offsets[file] = units
	return units
}

func (b *bridge) find(file, start, end, kind uint32) int64 {
	if int(file) >= len(b.files) {
		return -1
	}
	if units := b.units(file); units != nil {
		start, end = units[start], units[end]
	}
	source := b.files[file]
	index, ok := b.index[file]
	if !ok {
		index = map[key][]*ast.Node{}
		var visit func(n *ast.Node) bool
		visit = func(n *ast.Node) bool {
			at := scanner.GetTokenPosOfNode(n, source, false)
			if n.Kind == ast.KindSourceFile {
				at = 0
			}
			index[key{at, n.Kind}] = append(index[key{at, n.Kind}], n)
			n.ForEachChild(visit)
			return false
		}
		visit(source.AsNode())
		b.index[file] = index
	}
	for _, n := range index[key{int(start), ast.Kind(kind)}] {
		if n.End() == int(end) {
			return int64(b.node(n))
		}
	}
	return -1
}

//export tla_open
func tla_open(arguments *C.uint8_t, length C.size_t, lazy C.uint32_t, out *C.uint8_t, capacity C.size_t) unsafe.Pointer {
	lines := strings.Split(C.GoStringN((*C.char)(unsafe.Pointer(arguments)), C.int(length)), "\n")
	cwd := tspath.ToRootedDirectoryPath(lines[0], "/")
	libs := tspath.ToRootedDirectoryPath(lines[1], cwd)
	fs := bundled.WrapFS(osvfs.FS())
	if lines[1] == "" {
		libs = bundled.LibPath()
	}
	var flags []string
	for _, line := range lines[2:] {
		if line != "" {
			flags = append(flags, line)
		}
	}
	command := tsoptions.ParseCommandLine(flags, fs, cwd)
	host := compiler.NewCompilerHost(fs, libs, nil, nil, nil)
	program, err := compiler.NewProgram(context.Background(), compiler.ProgramOptions{
		ProgramConfig: compiler.ProgramConfig{Config: command},
		ProgramHosts:  compiler.ProgramHosts{Host: host},
	})
	if err != nil {
		fmt.Fprintln(os.Stderr, "tlabridge:", err)
		return nil
	}
	b := &bridge{
		program: program, files: program.SourceFiles(), fileIDs: map[*ast.SourceFile]uint32{},
		index: map[uint32]map[key][]*ast.Node{}, offsets: map[uint32][]uint32{},
		nodeIDs: map[*ast.Node]uint32{}, symbolIDs: map[*ast.Symbol]uint32{},
		typeIDs: map[*checker.Type]uint32{}, sigIDs: map[*checker.Signature]uint32{},
		out: unsafe.Pointer(out), capacity: int(capacity),
	}
	for i, file := range b.files {
		b.fileIDs[file] = uint32(i)
	}
	program.BindSourceFiles()
	b.c, b.done = program.GetTypeChecker(context.Background())
	if lazy == 0 {
		for _, file := range b.files {
			if !file.IsDeclarationFile {
				program.GetSemanticDiagnostics(context.Background(), file)
			}
		}
	}
	lock.Lock()
	defer lock.Unlock()
	bridges = append(bridges, b)
	return unsafe.Pointer(uintptr(len(bridges)))
}

//export tla_close
func tla_close(handle unsafe.Pointer) {
	b := bridges[uintptr(handle)-1]
	b.done()
	bridges[uintptr(handle)-1] = nil
}

//export tla_call
func tla_call(handle unsafe.Pointer, op, a, b2, c2, d C.uint32_t, text *C.uint8_t, length C.size_t) (result C.int64_t) {
	defer func() {
		if r := recover(); r != nil {
			result = -2
		}
	}()
	var name string
	if length > 0 {
		name = C.GoStringN((*C.char)(unsafe.Pointer(text)), C.int(length))
	}
	return C.int64_t(bridges[uintptr(handle)-1].query(uint32(op), uint32(a), uint32(b2), uint32(c2), uint32(d), name))
}

func (b *bridge) query(op, a, x, y, z uint32, name string) int64 {
	c, out := b.c, b.words()
	typeList := func(types []*checker.Type) int64 {
		for i, t := range types {
			out[i] = uint32(b.ty(t))
		}
		return int64(len(types))
	}
	symbolList := func(symbols []*ast.Symbol) int64 {
		for i, s := range symbols {
			out[i] = uint32(b.symbol(s))
		}
		return int64(len(symbols))
	}
	optionalNode := func(n *ast.Node) uint32 {
		if n == nil {
			return 0
		}
		return b.node(n) + 1
	}
	switch op {
	case 0:
		if a > uint32(ast.KindCount) {
			return -1
		}
		return b.text(0, strings.TrimPrefix(ast.Kind(a).String(), "Kind"))
	case 1:
		return b.find(a, x, y, z)
	case 2:
		n := b.nodes[a]
		source := ast.GetSourceFileOfNode(n)
		file := b.fileIDs[source]
		start := uint32(scanner.GetTokenPosOfNode(n, source, false))
		if n.Kind == ast.KindSourceFile {
			start = 0
		}
		end := uint32(n.End())
		if units := b.units(file); units != nil {
			unit := func(at uint32) uint32 {
				low, high := 0, len(units)
				for low < high {
					middle := (low + high) / 2
					if units[middle] < at {
						low = middle + 1
					} else {
						high = middle
					}
				}
				return uint32(low)
			}
			start, end = unit(start), unit(end)
		}
		out[0], out[1], out[2], out[3] = file, start, end, uint32(n.Kind)
		return 4
	case 3:
		if int(a) >= len(b.files) {
			return -1
		}
		return b.text(0, string(b.files[a].FileName()))
	case 10:
		return b.ty(c.GetTypeAtLocation(b.nodes[a]))
	case 11:
		return b.symbol(c.GetSymbolAtLocation(b.nodes[a]))
	case 12:
		return b.ty(c.GetTypeFromTypeNode(b.nodes[a]))
	case 13:
		return b.ty(c.GetContextualType(b.nodes[a], checker.ContextFlagsNone))
	case 14:
		return b.signature(c.GetSignatureFromDeclaration(b.nodes[a]))
	case 15:
		return b.symbol(c.GetShorthandAssignmentValueSymbol(b.nodes[a]))
	case 16:
		return b.symbol(c.ResolveName(name, b.nodes[a], ast.SymbolFlags(x), y != 0))
	case 17:
		return symbolList(c.GetSymbolsInScope(b.nodes[a], ast.SymbolFlags(x)))
	case 18:
		if c.IsOptionalParameter(b.nodes[a]) {
			return 1
		}
		return 0
	case 19:
		switch value := c.GetConstantValue(b.nodes[a]).(type) {
		case jsnum.Number:
			bits := math.Float64bits(float64(value))
			out[0], out[1] = uint32(bits), uint32(bits>>32)
			return 2
		case string:
			return 1_000_000_000 + b.text(0, value)
		}
		return -1
	case 30:
		t := b.types[a]
		out[0], out[1] = uint32(t.Flags()), uint32(t.ObjectFlags())
		out[2], out[3] = uint32(b.symbol(t.Symbol())+1), 0
		if t.Alias() != nil {
			out[3] = uint32(b.symbol(t.Alias().Symbol()) + 1)
		}
		out[4], out[5], out[6] = 0, 0, 0
		if t.Flags()&(checker.TypeFlagsStringLiteral|checker.TypeFlagsNumberLiteral|checker.TypeFlagsBigIntLiteral) != 0 {
			switch value := t.AsLiteralType().Value().(type) {
			case string:
				out[4], out[5] = 1, uint32(b.text(28, value))
			case jsnum.Number:
				bits := math.Float64bits(float64(value))
				out[4], out[5], out[6] = 2, uint32(bits), uint32(bits>>32)
			case jsnum.PseudoBigInt:
				out[4], out[5] = 3, uint32(b.text(28, value.Base10Value))
				if value.Negative {
					out[4] = 4
				}
			}
		}
		return 7
	case 31:
		t := b.types[a]
		if t.Flags()&checker.TypeFlagsUnionOrIntersection == 0 {
			return 0
		}
		return typeList(t.Types())
	case 32:
		t := b.types[a]
		if t.ObjectFlags()&checker.ObjectFlagsReference == 0 {
			return 0
		}
		return typeList(c.GetTypeArguments(t))
	case 33:
		if b.types[a].Alias() == nil {
			return 0
		}
		return typeList(b.types[a].Alias().TypeArguments())
	case 34:
		t := b.types[a]
		if !checker.IsTupleType(t) {
			return -1
		}
		tuple := t.TargetTupleType()
		out[0], out[1], out[2] = 0, uint32(tuple.FixedLength()), 0
		if tuple.IsReadonly() {
			out[2] = 1
		}
		flags := tuple.ElementFlags()
		for i, flag := range flags {
			if flag&(checker.ElementFlagsRequired|checker.ElementFlagsVariadic) != 0 {
				out[0]++
			}
			out[3+i] = uint32(flag)
		}
		return int64(3 + len(flags))
	case 35:
		t := b.types[a]
		switch x {
		case 0:
			return b.ty(c.GetApparentType(t))
		case 1:
			return b.ty(c.GetBaseConstraintOfType(t))
		case 2:
			return b.ty(c.GetAwaitedType(t))
		case 4:
			return b.ty(c.GetBaseTypeOfLiteralType(t))
		case 5:
			return b.ty(c.GetNonNullableType(t))
		case 6:
			if t.ObjectFlags()&checker.ObjectFlagsReference == 0 {
				return -1
			}
			return b.ty(t.Target())
		}
		return -3
	case 36:
		t := b.types[a]
		is := false
		switch x {
		case 0:
			is = c.IsArrayType(t)
		case 1:
			is = checker.IsTupleType(t)
		case 2:
			is = c.IsArrayLikeType(t)
		case 3:
			is = t == c.GetErrorType()
		}
		if is {
			return 1
		}
		return 0
	case 37:
		if c.IsTypeAssignableTo(b.types[a], b.types[x]) {
			return 1
		}
		return 0
	case 38:
		t := b.types[a]
		if t.ObjectFlags()&checker.ObjectFlagsClassOrInterface == 0 {
			return 0
		}
		return typeList(c.GetBaseTypes(t))
	case 39:
		return symbolList(c.GetPropertiesOfType(b.types[a]))
	case 40:
		return b.symbol(c.GetPropertyOfType(b.types[a], name))
	case 41:
		infos := c.GetIndexInfosOfType(b.types[a])
		for i, info := range infos {
			out[i*4], out[i*4+1] = uint32(b.ty(info.KeyType())), uint32(b.ty(info.ValueType()))
			out[i*4+2], out[i*4+3] = 0, optionalNode(info.Declaration())
			if info.IsReadonly() {
				out[i*4+2] = 1
			}
		}
		return int64(len(infos) * 4)
	case 42:
		signatures := c.GetSignaturesOfType(b.types[a], checker.SignatureKind(x))
		for i, s := range signatures {
			out[i] = uint32(b.signature(s))
		}
		return int64(len(signatures))
	case 43:
		var enclosing *ast.Node
		if x != 0 {
			enclosing = b.nodes[x-1]
		}
		return b.text(0, c.TypeToStringEx(b.types[a], enclosing, checker.TypeFormatFlags(y), nil))
	case 44:
		return b.ty(c.GetNullableType(b.types[a], checker.TypeFlags(x)))
	case 45:
		return b.ty([]*checker.Type{c.GetAnyType(), c.GetStringType(), c.GetNumberType(), c.GetBooleanType(), c.GetBigIntType(), c.GetESSymbolType(), c.GetUndefinedType()}[a])
	case 50:
		s := b.symbols[a]
		out[0], out[1], out[2] = uint32(s.Flags()), uint32(s.CheckFlags()), optionalNode(s.ValueDeclaration())
		return b.text(12, s.Name())
	case 51:
		for i, n := range b.symbols[a].Declarations() {
			out[i] = b.node(n)
		}
		return int64(len(b.symbols[a].Declarations()))
	case 52:
		return b.ty(c.GetTypeOfSymbol(b.symbols[a]))
	case 53:
		return b.ty(c.GetDeclaredTypeOfSymbol(b.symbols[a]))
	case 54:
		return b.ty(c.GetTypeOfSymbolAtLocation(b.symbols[a], b.nodes[x]))
	case 55:
		if b.symbols[a].Flags()&ast.SymbolFlagsAlias == 0 {
			return -1
		}
		return b.symbol(c.GetAliasedSymbol(b.symbols[a]))
	case 56:
		return symbolList(c.GetExportsOfModule(b.symbols[a]))
	case 60:
		s := b.signatures[a]
		out[0], out[1], out[2] = optionalNode(s.Declaration()), uint32(b.symbol(s.ThisParameter())+1), uint32(len(s.Parameters()))
		at := 3
		for _, p := range s.Parameters() {
			out[at] = uint32(b.symbol(p))
			at++
		}
		for _, t := range s.TypeParameters() {
			out[at] = uint32(b.ty(t))
			at++
		}
		return int64(at)
	case 61:
		return b.ty(c.GetReturnTypeOfSignature(b.signatures[a]))
	case 62:
		p := c.GetTypePredicateOfSignature(b.signatures[a])
		if p == nil {
			return -1
		}
		out[0], out[1], out[2] = uint32(p.Kind()), uint32(p.ParameterIndex()+1), uint32(b.ty(p.Type())+1)
		return b.text(12, p.ParameterName())
	case 63:
		return b.text(0, c.SignatureToStringEx(b.signatures[a], nil, checker.TypeFormatFlagsNone, nil))
	}
	return -3
}
