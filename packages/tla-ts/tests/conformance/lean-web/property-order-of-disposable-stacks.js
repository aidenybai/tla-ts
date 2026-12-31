// not yet: v8, spidermonkey, javascriptcore
// Nothing says in which order a built-in object has its properties. Here it is that of the text, and each engine has an order of its own.
for (const object of [DisposableStack.prototype, AsyncDisposableStack.prototype, SuppressedError.prototype]) log(Reflect.ownKeys(object).map(String).join(' '));
/* v8:
"constructor use dispose adopt defer move disposed Symbol(Symbol.dispose) Symbol(Symbol.toStringTag)"
"constructor use disposeAsync adopt defer move disposed Symbol(Symbol.asyncDispose) Symbol(Symbol.toStringTag)"
"constructor name message"
spidermonkey:
"use dispose defer move adopt disposed constructor Symbol(Symbol.dispose) Symbol(Symbol.toStringTag)"
"adopt defer disposeAsync move use disposed constructor Symbol(Symbol.asyncDispose) Symbol(Symbol.toStringTag)"
"message name constructor"
javascriptcore:
"adopt defer dispose disposed use move constructor Symbol(Symbol.dispose) Symbol(Symbol.toStringTag)"
"adopt defer disposeAsync disposed move use constructor Symbol(Symbol.asyncDispose) Symbol(Symbol.toStringTag)"
"name message constructor"
test262:
"adopt constructor defer dispose disposed move use Symbol(Symbol.dispose) Symbol(Symbol.toStringTag)"
"adopt constructor defer disposeAsync disposed move use Symbol(Symbol.asyncDispose) Symbol(Symbol.toStringTag)"
"constructor message name"
*/
