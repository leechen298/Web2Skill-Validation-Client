import path from "node:path";
import ts from "typescript";
import type { SafeCandidate } from "./candidate-reader.js";
import { candidateJson } from "./candidate-reader.js";
import type { Capability, CapabilityBundle, IndependentOperation } from "./private-baseline.js";

type McpExpectation = Readonly<{
  toolName: string;
  sideEffect: IndependentOperation["sideEffect"];
  authentication: IndependentOperation["authentication"];
}>;

type DraftInput = Readonly<{
  name: string;
  valueType: "string" | "number" | "boolean" | "object" | "array";
  required: boolean;
  evidenceRefs: readonly string[];
}>;

type DraftProvenance = Readonly<{
  field: string;
  source: "provided" | "context" | "constant" | "prior_response";
  sourceDetail: string;
  evidenceRefs: readonly string[];
}>;

type DraftStep = Readonly<{
  stepId: string;
  order: number;
  method: string;
  inputMappings: readonly Readonly<{
    inputName: string;
    target: "path" | "query" | "header" | "body" | "context";
    targetPath: string;
    evidenceRefs: readonly string[];
  }>[];
}>;

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, nested]) => `${JSON.stringify(key)}:${stable(nested)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function parseJavaScript(source: string): ts.SourceFile | undefined {
  const file = ts.createSourceFile("candidate.mjs", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const diagnostics = (file as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics ?? [];
  return diagnostics.length === 0 ? file : undefined;
}

function visit(node: ts.Node, predicate: (candidate: ts.Node) => boolean): boolean {
  if (predicate(node)) return true;
  let found = false;
  node.forEachChild((child) => {
    if (!found && visit(child, predicate)) found = true;
  });
  return found;
}

function localImportTarget(
  candidate: SafeCandidate,
  importer: string,
  specifier: string,
): string | undefined {
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) return undefined;
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(importer), specifier));
  if (resolved === ".." || resolved.startsWith("../") || path.posix.isAbsolute(resolved)) return undefined;
  return candidate.files.has(resolved) ? resolved : undefined;
}

function importsResolve(candidate: SafeCandidate, importer: string, file: ts.SourceFile): boolean {
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteralLike(statement.moduleSpecifier)) continue;
    const specifier = statement.moduleSpecifier.text;
    if ((specifier.startsWith("./") || specifier.startsWith("../")) && localImportTarget(candidate, importer, specifier) === undefined) {
      return false;
    }
  }
  return !visit(file, (node) => ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword);
}

function propertyName(node: ts.ObjectLiteralElementLike): string | undefined {
  if (!ts.isPropertyAssignment(node) && !ts.isShorthandPropertyAssignment(node) && !ts.isMethodDeclaration(node)) return undefined;
  const name = node.name;
  return ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name) ? name.text : undefined;
}

function property(object: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined {
  const entry = object.properties.find((candidate) => propertyName(candidate) === name);
  if (entry === undefined) return undefined;
  if (ts.isPropertyAssignment(entry)) return entry.initializer;
  if (ts.isShorthandPropertyAssignment(entry)) return entry.name;
  return undefined;
}

function propertyAccess(node: ts.Node, name: string): boolean {
  return ts.isPropertyAccessExpression(node) && node.name.text === name;
}

function hasExportedFunction(file: ts.SourceFile, name: string, requireAsync: boolean): ts.FunctionDeclaration | undefined {
  return file.statements.find((statement): statement is ts.FunctionDeclaration =>
    ts.isFunctionDeclaration(statement) &&
    statement.name?.text === name &&
    statement.body !== undefined &&
    statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) === true &&
    (!requireAsync || statement.modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword)),
  );
}

const unsupportedLiteral = Symbol("unsupportedLiteral");

function jsonLiteralValue(node: ts.Expression): unknown | typeof unsupportedLiteral {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (node.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)) {
    return -Number(node.operand.text);
  }
  if (ts.isArrayLiteralExpression(node)) {
    const values = node.elements.map((element) => jsonLiteralValue(element as ts.Expression));
    return values.includes(unsupportedLiteral) ? unsupportedLiteral : values;
  }
  if (ts.isObjectLiteralExpression(node)) {
    const value: Record<string, unknown> = {};
    for (const entry of node.properties) {
      if (!ts.isPropertyAssignment(entry)) return unsupportedLiteral;
      const name = propertyName(entry);
      const nested = jsonLiteralValue(entry.initializer);
      if (name === undefined || nested === unsupportedLiteral) return unsupportedLiteral;
      value[name] = nested;
    }
    return value;
  }
  return unsupportedLiteral;
}

function operationRootName(
  candidate: SafeCandidate,
  importer: string,
  file: ts.SourceFile,
  operation: IndependentOperation,
): string | undefined {
  for (const statement of file.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteralLike(statement.moduleSpecifier) ||
      statement.importClause?.name === undefined
    ) {
      continue;
    }
    const target = localImportTarget(candidate, importer, statement.moduleSpecifier.text);
    if (target === undefined || !target.endsWith(".json")) continue;
    const imported = candidateJson(candidate, target);
    if (stable(imported) === stable(operation)) return statement.importClause.name.text;
  }
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || declaration.initializer === undefined) continue;
      const literal = jsonLiteralValue(declaration.initializer);
      if (literal !== unsupportedLiteral && stable(literal) === stable(operation)) return declaration.name.text;
    }
  }
  return undefined;
}

function operationAliases(file: ts.SourceFile, importedName: string): Set<string> {
  const aliases = new Set([importedName]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const statement of file.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const declaration of statement.declarationList.declarations) {
        if (
          ts.isIdentifier(declaration.name) &&
          declaration.initializer !== undefined &&
          ts.isIdentifier(declaration.initializer) &&
          aliases.has(declaration.initializer.text) &&
          !aliases.has(declaration.name.text)
        ) {
          aliases.add(declaration.name.text);
          changed = true;
        }
      }
    }
  }
  return aliases;
}

function expressionUsesOperationProperty(node: ts.Node, aliases: ReadonlySet<string>, name: string): boolean {
  return visit(node, (candidate) =>
    ts.isPropertyAccessExpression(candidate) &&
    candidate.name.text === name &&
    ts.isIdentifier(candidate.expression) &&
    aliases.has(candidate.expression.text),
  );
}

function meaningfulPrepareStep(fn: ts.FunctionDeclaration): boolean {
  if (fn.body === undefined || fn.parameters.length < 3) return false;
  const parameterNames = fn.parameters.map((parameter) => ts.isIdentifier(parameter.name) ? parameter.name.text : undefined);
  const [stepName, inputName, outputsName] = parameterNames;
  if (stepName === undefined || inputName === undefined || outputsName === undefined) return false;
  const uses = (name: string): boolean => visit(fn.body!, (node) => ts.isIdentifier(node) && node.text === name);
  return (
    uses(stepName) &&
    uses(inputName) &&
    uses(outputsName) &&
    visit(fn.body, (node) => propertyAccess(node, "bindings")) &&
    visit(fn.body, (node) => ts.isReturnStatement(node) && node.expression !== undefined)
  );
}

function canonicalFailureControl(fn: ts.FunctionDeclaration, aliases: ReadonlySet<string>): boolean {
  if (fn.body === undefined) return false;
  const stepNames = new Set<string>();
  const responseNames = new Set<string>();
  visit(fn.body, (node) => {
    if (
      ts.isForOfStatement(node) && expressionUsesOperationProperty(node.expression, aliases, "steps") &&
      ts.isVariableDeclarationList(node.initializer)
    ) {
      for (const declaration of node.initializer.declarations) {
        if (ts.isIdentifier(declaration.name)) stepNames.add(declaration.name.text);
      }
    }
    if (
      ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined &&
      visit(node.initializer, (nested) =>
        ts.isCallExpression(nested) && visit(nested.expression, (callee) =>
          ts.isIdentifier(callee) && callee.text === "fetch" || propertyAccess(callee, "fetch")),
      )
    ) responseNames.add(node.name.text);
    return false;
  });
  const isResponseStatus = (node: ts.Node): boolean =>
    ts.isPropertyAccessExpression(node) && node.name.text === "status" &&
    ts.isIdentifier(node.expression) && responseNames.has(node.expression.text);
  const statusAliases = new Set<string>();
  visit(fn.body, (node) => {
    if (
      ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined &&
      visit(node.initializer, isResponseStatus)
    ) statusAliases.add(node.name.text);
    return false;
  });
  const conditionUsesStatus = (node: ts.Node): boolean => visit(node, (nested) =>
    isResponseStatus(nested) || ts.isIdentifier(nested) && statusAliases.has(nested.text),
  );
  const isCanonicalGuard = (node: ts.IfStatement): boolean => {
    if (
      !ts.isPrefixUnaryExpression(node.expression) ||
      node.expression.operator !== ts.SyntaxKind.ExclamationToken ||
      !ts.isCallExpression(node.expression.operand) ||
      !ts.isPropertyAccessExpression(node.expression.operand.expression) ||
      node.expression.operand.expression.name.text !== "includes"
    ) return false;
    const receiver = node.expression.operand.expression.expression;
    const argument = node.expression.operand.arguments[0];
    return ts.isPropertyAccessExpression(receiver) && receiver.name.text === "successStatusCodes" &&
      ts.isIdentifier(receiver.expression) && stepNames.has(receiver.expression.text) &&
      argument !== undefined && isResponseStatus(argument) &&
      visit(node.thenStatement, (nested) => ts.isThrowStatement(nested));
  };
  const callsFetch = (node: ts.Node): boolean => visit(node, (nested) =>
    ts.isCallExpression(nested) && visit(nested.expression, (callee) =>
      ts.isIdentifier(callee) && callee.text === "fetch" || propertyAccess(callee, "fetch")),
  );
  let canonicalGuardFound = false;
  let invalid = false;
  visit(fn.body, (node) => {
    if (ts.isIfStatement(node) && conditionUsesStatus(node.expression)) {
      if (isCanonicalGuard(node)) canonicalGuardFound = true;
      else invalid = true;
    } else if (ts.isConditionalExpression(node) && conditionUsesStatus(node.condition)) invalid = true;
    else if ((ts.isWhileStatement(node) || ts.isDoStatement(node)) && conditionUsesStatus(node.expression)) invalid = true;
    else if (ts.isForStatement(node) && node.condition !== undefined && conditionUsesStatus(node.condition)) invalid = true;
    if (ts.isCatchClause(node) && callsFetch(node.block)) invalid = true;
    if (
      ts.isCallExpression(node) && propertyAccess(node.expression, "catch") &&
      node.arguments.some((argument) => callsFetch(argument))
    ) invalid = true;
    return invalid;
  });
  return canonicalGuardFound && !invalid;
}

function meaningfulExecute(fn: ts.FunctionDeclaration, aliases: ReadonlySet<string>): boolean {
  if (fn.body === undefined || fn.parameters.length < 1) return false;
  const hasStepLoop = visit(fn.body, (node) =>
    ts.isForOfStatement(node) && expressionUsesOperationProperty(node.expression, aliases, "steps"),
  );
  const callsPrepare = visit(fn.body, (node) =>
    ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "prepareStep",
  );
  const callsFetch = visit(fn.body, (node) =>
    ts.isCallExpression(node) && visit(node.expression, (callee) =>
      ts.isIdentifier(callee) && callee.text === "fetch" || propertyAccess(callee, "fetch")),
  );
  const checksStatus = canonicalFailureControl(fn, aliases);
  const parsesJson = visit(fn.body, (node) => ts.isCallExpression(node) && propertyAccess(node.expression, "json"));
  const outputNames = new Set<string>();
  visit(fn.body, (node) => {
    if (
      ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined &&
      expressionUsesOperationProperty(node.initializer, aliases, "outputStepId")
    ) outputNames.add(node.name.text);
    return false;
  });
  const returnsOutput = visit(fn.body, (node) =>
    ts.isReturnStatement(node) &&
    node.expression !== undefined &&
    (expressionUsesOperationProperty(node.expression, aliases, "outputStepId") ||
      visit(node.expression, (nested) => ts.isIdentifier(nested) && outputNames.has(nested.text))),
  );
  return hasStepLoop && callsPrepare && callsFetch && checksStatus && parsesJson && returnsOutput;
}

export type StaticContractDiagnostic = Readonly<{ passed: boolean; reason: string }>;

function staticDiagnostic(passed: boolean, reason: string): StaticContractDiagnostic {
  return Object.freeze({ passed, reason });
}

export function functionCoreContractDiagnostic(
  candidate: SafeCandidate,
  source: string,
  operation: IndependentOperation,
): StaticContractDiagnostic {
  const file = parseJavaScript(source);
  if (file === undefined || !importsResolve(candidate, "function-core/index.mjs", file)) {
    return staticDiagnostic(false, "FUNCTION_LOCAL_IMPORT_INVALID");
  }
  const importedName = operationRootName(candidate, "function-core/index.mjs", file, operation);
  if (importedName === undefined) return staticDiagnostic(false, "FUNCTION_OPERATION_SOURCE_MISMATCH");
  const aliases = operationAliases(file, importedName);
  const prepare = hasExportedFunction(file, "prepareStep", false);
  const execute = hasExportedFunction(file, "execute", true);
  if (prepare === undefined || !meaningfulPrepareStep(prepare)) {
    return staticDiagnostic(false, "FUNCTION_PREPARE_STEP_MISMATCH");
  }
  if (execute === undefined || !meaningfulExecute(execute, aliases)) {
    return staticDiagnostic(false, "FUNCTION_EXECUTE_MISMATCH");
  }
  return staticDiagnostic(true, "MATCHED");
}

export function functionCoreContract(
  candidate: SafeCandidate,
  source: string,
  operation: IndependentOperation,
): boolean {
  return functionCoreContractDiagnostic(candidate, source, operation).passed;
}

type ExportedCallable = Readonly<{
  body: ts.ConciseBody;
  async: boolean;
  parameterCount: number;
}>;

function exportedCallable(file: ts.SourceFile, name: string): ExportedCallable | undefined {
  for (const statement of file.statements) {
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.name?.text === name &&
      statement.body !== undefined &&
      statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) === true
    ) {
      return {
        body: statement.body,
        async: statement.modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword),
        parameterCount: statement.parameters.length,
      };
    }
    if (
      ts.isVariableStatement(statement) &&
      statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) === true
    ) {
      for (const declaration of statement.declarationList.declarations) {
        if (
          !ts.isIdentifier(declaration.name) || declaration.name.text !== name ||
          declaration.initializer === undefined ||
          !(ts.isArrowFunction(declaration.initializer) || ts.isFunctionExpression(declaration.initializer))
        ) continue;
        return {
          body: declaration.initializer.body,
          async: declaration.initializer.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword) === true,
          parameterCount: declaration.initializer.parameters.length,
        };
      }
    }
  }
  return undefined;
}

function callsFetch(node: ts.Node): boolean {
  return visit(node, (candidate) =>
    ts.isCallExpression(candidate) && (
      ts.isIdentifier(candidate.expression) && candidate.expression.text === "fetch" ||
      ts.isPropertyAccessExpression(candidate.expression) && candidate.expression.name.text === "fetch"
    ),
  );
}

function hasMeaningfulReturn(node: ts.Node): boolean {
  if (!ts.isBlock(node)) return true;
  return visit(node, (candidate) => ts.isReturnStatement(candidate) && candidate.expression !== undefined);
}

function hasHttpExecutionEntry(callable: ExportedCallable): boolean {
  if (!callable.async || callable.parameterCount < 1 || !hasMeaningfulReturn(callable.body)) return false;
  return callsFetch(callable.body) || visit(callable.body, (node) =>
    ts.isCallExpression(node) && !(
      ts.isIdentifier(node.expression) && ["Object", "Array", "String", "Number", "Boolean"].includes(node.expression.text)
    ),
  );
}

/**
 * Verifies the public Function surface of a multi-capability bundle. HTTP request
 * fidelity is intentionally left to isolated runtime vectors; this static check
 * only proves that each declared capability has a callable entry point and that
 * local capabilities cannot perform a network request.
 */
export function functionCoreBundleContractDiagnostic(
  candidate: SafeCandidate,
  source: string,
  bundle: CapabilityBundle,
): StaticContractDiagnostic {
  const file = parseJavaScript(source);
  if (file === undefined || !importsResolve(candidate, "function-core/index.mjs", file)) {
    return staticDiagnostic(false, "FUNCTION_LOCAL_IMPORT_INVALID");
  }
  for (const capability of bundle.capabilities) {
    const callable = exportedCallable(file, capability.functionExport);
    if (callable === undefined || callable.parameterCount < 1 || !hasMeaningfulReturn(callable.body)) {
      return staticDiagnostic(false, "FUNCTION_EXPORT_SET_MISMATCH");
    }
    if (capability.implementation.kind === "local" && callsFetch(callable.body)) {
      return staticDiagnostic(false, "FUNCTION_LOCAL_FETCH_FORBIDDEN");
    }
    if (capability.implementation.kind === "http" && !hasHttpExecutionEntry(callable)) {
      return staticDiagnostic(false, "FUNCTION_HTTP_ENTRY_MISMATCH");
    }
  }
  return staticDiagnostic(true, "MATCHED");
}

export function functionCoreBundleContract(
  candidate: SafeCandidate,
  source: string,
  bundle: CapabilityBundle,
): boolean {
  return functionCoreBundleContractDiagnostic(candidate, source, bundle).passed;
}

type ZodField = Readonly<{ type: "string" | "number" | "boolean" | "object" | "array"; required: boolean }>;

function zodField(file: ts.SourceFile, expression: ts.Expression): ZodField | undefined {
  let current = resolvedExpression(file, expression);
  let required = true;
  for (let depth = 0; depth < 16 && ts.isCallExpression(current); depth += 1) {
    const callee = current.expression;
    if (!ts.isPropertyAccessExpression(callee)) return undefined;
    const method = callee.name.text;
    if (method === "optional" || method === "default") required = false;
    if (method === "literal" && ts.isIdentifier(callee.expression) && callee.expression.text === "z") {
      const literal = current.arguments[0];
      if (literal !== undefined && ts.isStringLiteralLike(literal)) return { type: "string", required };
      if (literal !== undefined && ts.isNumericLiteral(literal)) return { type: "number", required };
      if (literal?.kind === ts.SyntaxKind.TrueKeyword || literal?.kind === ts.SyntaxKind.FalseKeyword) return { type: "boolean", required };
      return undefined;
    }
    if (["string", "number", "boolean", "object", "record", "array", "enum"].includes(method)) {
      const receiver = callee.expression;
      const isZod = ts.isIdentifier(receiver) ||
        ts.isPropertyAccessExpression(receiver) && ts.isIdentifier(receiver.expression) && receiver.expression.text === "z" && receiver.name.text === "coerce";
      return isZod ? { type: method === "enum" ? "string" : method === "record" ? "object" : method as ZodField["type"], required } : undefined;
    }
    current = resolvedExpression(file, callee.expression);
  }
  return undefined;
}

function zodObjectFields(file: ts.SourceFile, expression: ts.Expression): Map<string, ZodField> | undefined {
  let current = expression;
  for (let depth = 0; depth < 16 && ts.isCallExpression(current) && ts.isPropertyAccessExpression(current.expression); depth += 1) {
    if (current.expression.name.text === "object") break;
    current = current.expression.expression;
  }
  if (!ts.isCallExpression(current) || !ts.isPropertyAccessExpression(current.expression)) return undefined;
  if (current.expression.name.text !== "object" || !ts.isIdentifier(current.expression.expression)) {
    return undefined;
  }
  const shape = current.arguments[0];
  if (shape === undefined || !ts.isObjectLiteralExpression(shape)) return undefined;
  const fields = new Map<string, ZodField>();
  for (const entry of shape.properties) {
    if (!ts.isPropertyAssignment(entry) && !ts.isShorthandPropertyAssignment(entry)) return undefined;
    const name = propertyName(entry);
    const initializer = ts.isPropertyAssignment(entry) ? entry.initializer : entry.name;
    const descriptor = zodField(file, initializer);
    if (name === undefined || descriptor === undefined || fields.has(name)) return undefined;
    fields.set(name, descriptor);
  }
  return fields;
}

function topLevelInitializer(file: ts.SourceFile, name: string): ts.Expression | undefined {
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.name.text === name) return declaration.initializer;
    }
  }
  return undefined;
}

function resolvedExpression(file: ts.SourceFile, expression: ts.Expression): ts.Expression {
  if (!ts.isIdentifier(expression)) return expression;
  return topLevelInitializer(file, expression.text) ?? expression;
}

function objectFields(file: ts.SourceFile, object: ts.ObjectLiteralExpression): Map<string, ZodField> | undefined {
  const fields = new Map<string, ZodField>();
  for (const entry of object.properties) {
    if (!ts.isPropertyAssignment(entry) && !ts.isShorthandPropertyAssignment(entry)) return undefined;
    const name = propertyName(entry);
    const initializer = ts.isPropertyAssignment(entry) ? entry.initializer : entry.name;
    const descriptor = zodField(file, initializer);
    if (name === undefined || descriptor === undefined || fields.has(name)) return undefined;
    fields.set(name, descriptor);
  }
  return fields;
}

function registeredTool(file: ts.SourceFile): Readonly<{
  name: string;
  fields: ReadonlyMap<string, ZodField>;
  callback: ts.ArrowFunction | ts.FunctionExpression;
  wrappedInputName: string;
  annotations: Readonly<{
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
  }> | undefined;
}> | undefined {
  let found: ReturnType<typeof registeredTool>;
  visit(file, (node) => {
    if (
      found !== undefined ||
      !ts.isCallExpression(node) ||
      !ts.isPropertyAccessExpression(node.expression) ||
      !["registerTool", "tool"].includes(node.expression.name.text)
    ) return false;
    const [nameExpression, configExpression] = node.arguments;
    const callbackNode = node.arguments.at(-1);
    if (
      nameExpression === undefined || configExpression === undefined ||
      callbackNode === undefined || !(ts.isArrowFunction(callbackNode) || ts.isFunctionExpression(callbackNode))
    ) return false;
    const nameNode = resolvedExpression(file, nameExpression);
    const configNode = resolvedExpression(file, configExpression);
    if (!ts.isStringLiteralLike(nameNode) || !ts.isObjectLiteralExpression(configNode)) return false;
    const schema = property(configNode, "inputSchema");
    if (schema === undefined) return false;
    const resolvedSchema = resolvedExpression(file, schema);
    const wrapper = ts.isObjectLiteralExpression(resolvedSchema) ? property(resolvedSchema, "input") : undefined;
    const wrappedFields = wrapper === undefined ? undefined : zodObjectFields(file, resolvedExpression(file, wrapper));
    const fields = wrappedFields ??
      (ts.isObjectLiteralExpression(resolvedSchema) ? objectFields(file, resolvedSchema) : zodObjectFields(file, resolvedSchema));
    if (fields === undefined) return false;
    const annotationExpression = property(configNode, "annotations");
    let annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean } | undefined;
    if (annotationExpression !== undefined) {
      const resolvedAnnotations = resolvedExpression(file, annotationExpression);
      if (!ts.isObjectLiteralExpression(resolvedAnnotations)) return false;
      const readOnly = property(resolvedAnnotations, "readOnlyHint");
      const destructive = property(resolvedAnnotations, "destructiveHint");
      const idempotent = property(resolvedAnnotations, "idempotentHint");
      if (
        readOnly === undefined || destructive === undefined || idempotent === undefined ||
        ![readOnly, destructive, idempotent].every((value) => value.kind === ts.SyntaxKind.TrueKeyword || value.kind === ts.SyntaxKind.FalseKeyword)
      ) return false;
      annotations = {
        readOnlyHint: readOnly.kind === ts.SyntaxKind.TrueKeyword,
        destructiveHint: destructive.kind === ts.SyntaxKind.TrueKeyword,
        idempotentHint: idempotent.kind === ts.SyntaxKind.TrueKeyword,
      };
    }
    found = {
      name: nameNode.text,
      fields,
      callback: callbackNode,
      wrappedInputName: wrappedFields === undefined ? "" : "input",
      annotations,
    };
    return true;
  });
  return found;
}

type RegisteredTool = NonNullable<ReturnType<typeof registeredTool>>;

function parsedRegisteredTool(file: ts.SourceFile, node: ts.CallExpression): RegisteredTool | undefined {
  if (
    !ts.isPropertyAccessExpression(node.expression) ||
    !["registerTool", "tool"].includes(node.expression.name.text)
  ) return undefined;
  const [nameExpression, configExpression] = node.arguments;
  const callbackNode = node.arguments.at(-1);
  if (
    nameExpression === undefined || configExpression === undefined || callbackNode === undefined ||
    !(ts.isArrowFunction(callbackNode) || ts.isFunctionExpression(callbackNode))
  ) return undefined;
  const nameNode = resolvedExpression(file, nameExpression);
  const configNode = resolvedExpression(file, configExpression);
  if (!ts.isStringLiteralLike(nameNode) || !ts.isObjectLiteralExpression(configNode)) return undefined;
  const schema = property(configNode, "inputSchema");
  if (schema === undefined) return undefined;
  const resolvedSchema = resolvedExpression(file, schema);
  const wrapper = ts.isObjectLiteralExpression(resolvedSchema) ? property(resolvedSchema, "input") : undefined;
  const wrappedFields = wrapper === undefined ? undefined : zodObjectFields(file, resolvedExpression(file, wrapper));
  const fields = wrappedFields ??
    (ts.isObjectLiteralExpression(resolvedSchema) ? objectFields(file, resolvedSchema) : zodObjectFields(file, resolvedSchema));
  if (fields === undefined) return undefined;
  const annotationExpression = property(configNode, "annotations");
  let annotations: RegisteredTool["annotations"];
  if (annotationExpression !== undefined) {
    const resolvedAnnotations = resolvedExpression(file, annotationExpression);
    if (!ts.isObjectLiteralExpression(resolvedAnnotations)) return undefined;
    const readOnly = property(resolvedAnnotations, "readOnlyHint");
    const destructive = property(resolvedAnnotations, "destructiveHint");
    const idempotent = property(resolvedAnnotations, "idempotentHint");
    if (
      readOnly === undefined || destructive === undefined || idempotent === undefined ||
      ![readOnly, destructive, idempotent].every((value) =>
        value.kind === ts.SyntaxKind.TrueKeyword || value.kind === ts.SyntaxKind.FalseKeyword)
    ) return undefined;
    annotations = {
      readOnlyHint: readOnly.kind === ts.SyntaxKind.TrueKeyword,
      destructiveHint: destructive.kind === ts.SyntaxKind.TrueKeyword,
      idempotentHint: idempotent.kind === ts.SyntaxKind.TrueKeyword,
    };
  }
  return {
    name: nameNode.text,
    fields,
    callback: callbackNode,
    wrappedInputName: wrappedFields === undefined ? "" : "input",
    annotations,
  };
}

function registeredTools(file: ts.SourceFile): Readonly<{ tools: readonly RegisteredTool[]; registrationCount: number }> {
  const tools: RegisteredTool[] = [];
  let registrationCount = 0;
  const collect = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
      ["registerTool", "tool"].includes(node.expression.name.text)
    ) {
      registrationCount += 1;
      const parsed = parsedRegisteredTool(file, node);
      if (parsed !== undefined) tools.push(parsed);
    }
    node.forEachChild(collect);
  };
  collect(file);
  return { tools, registrationCount };
}

function importedFunctionExports(file: ts.SourceFile, candidate: SafeCandidate): ReadonlyMap<string, string> {
  const imported = new Map<string, string>();
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteralLike(statement.moduleSpecifier)) continue;
    if (localImportTarget(candidate, "mcp-tool/index.mjs", statement.moduleSpecifier.text) !== "function-core/index.mjs") continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings === undefined || !ts.isNamedImports(bindings)) continue;
    for (const element of bindings.elements) {
      imported.set((element.propertyName ?? element.name).text, element.name.text);
    }
  }
  return imported;
}

function importedExecute(file: ts.SourceFile, candidate: SafeCandidate): string | undefined {
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteralLike(statement.moduleSpecifier)) continue;
    const target = localImportTarget(candidate, "mcp-tool/index.mjs", statement.moduleSpecifier.text);
    if (target !== "function-core/index.mjs") continue;
    const elements = statement.importClause?.namedBindings;
    if (elements === undefined || !ts.isNamedImports(elements)) continue;
    const imported = elements.elements.find((element) => (element.propertyName ?? element.name).text === "execute");
    if (imported !== undefined) return imported.name.text;
  }
  return undefined;
}

function callbackInputName(callback: ts.ArrowFunction | ts.FunctionExpression, propertyName: string): string | undefined {
  const parameter = callback.parameters[0];
  if (parameter === undefined) return undefined;
  if (propertyName === "" && ts.isIdentifier(parameter.name)) return parameter.name.text;
  if (!ts.isObjectBindingPattern(parameter.name)) return undefined;
  const element = parameter.name.elements.find((candidate) => {
    const original = candidate.propertyName ?? candidate.name;
    return ts.isIdentifier(original) && original.text === propertyName;
  });
  return element !== undefined && ts.isIdentifier(element.name) ? element.name.text : undefined;
}

function callbackContract(
  callback: ts.ArrowFunction | ts.FunctionExpression,
  executeName: string,
  inputName: string,
  requireDryRun: boolean,
): boolean {
  const body = callback.body;
  const callsExecuteWithInput = visit(body, (node) =>
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) && node.expression.text === executeName &&
    node.arguments.length >= 1 && node.arguments[0] !== undefined &&
    ts.isIdentifier(node.arguments[0]) && node.arguments[0].text === inputName,
  );
  const resultNames = new Set<string>();
  visit(body, (node) => {
    if (
      ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined &&
      visit(node.initializer, (nested) =>
        ts.isCallExpression(nested) && ts.isIdentifier(nested.expression) && nested.expression.text === executeName,
      )
    ) resultNames.add(node.name.text);
    return false;
  });
  const returnsStructured = visit(body, (node) =>
    ts.isPropertyAssignment(node) && propertyName(node) === "structuredContent" &&
    (visit(node.initializer, (nested) =>
      ts.isCallExpression(nested) && ts.isIdentifier(nested.expression) && nested.expression.text === executeName
    ) || visit(node.initializer, (nested) => ts.isIdentifier(nested) && resultNames.has(nested.text))),
  );
  const returnsExecuteResult = visit(body, (node) =>
    ts.isReturnStatement(node) && node.expression !== undefined &&
    visit(node.expression, (nested) =>
      ts.isCallExpression(nested) && ts.isIdentifier(nested.expression) && nested.expression.text === executeName,
    ),
  );
  if (!callsExecuteWithInput || (!returnsStructured && !returnsExecuteResult)) return false;
  if (!requireDryRun) return true;
  if (!ts.isBlock(body)) return false;
  return dryRunPrecedesCall(body, executeName);
}

function dryRunPrecedesCall(body: ts.Block, calleeName: string): boolean {
  const executeIndex = body.statements.findIndex((statement) => visit(statement, (node) =>
    ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === calleeName,
  ));
  const dryRunIndex = body.statements.findIndex((statement) =>
    ts.isIfStatement(statement) &&
    visit(statement.expression, (node) =>
      ts.isStringLiteralLike(node) && node.text === "WEB2SKILL_DRY_RUN" || propertyAccess(node, "WEB2SKILL_DRY_RUN")) &&
    visit(statement.thenStatement, (node) => ts.isReturnStatement(node)) &&
    !visit(statement.thenStatement, (node) => ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === calleeName) &&
    !visit(statement.thenStatement, (node) => {
      const forbiddenCalls = new Set([
        "fetch", "writeFile", "writeFileSync", "appendFile", "appendFileSync", "rm", "rmSync",
        "unlink", "unlinkSync", "spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork",
      ]);
      if (ts.isCallExpression(node)) {
        if (ts.isIdentifier(node.expression)) return forbiddenCalls.has(node.expression.text);
        if (ts.isPropertyAccessExpression(node.expression)) return forbiddenCalls.has(node.expression.name.text);
      }
      return ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "Worker";
    }),
  );
  return dryRunIndex >= 0 && executeIndex > dryRunIndex;
}

function toolInvoker(file: ts.SourceFile, executeName: string): Readonly<{ name: string; dryRunChecked: boolean }> {
  for (const statement of file.statements) {
    if (!ts.isFunctionDeclaration(statement) || statement.name === undefined || statement.body === undefined) continue;
    const input = statement.parameters[0];
    if (input === undefined || !ts.isIdentifier(input.name)) continue;
    const inputName = input.name.text;
    const callsExecute = visit(statement.body, (node) =>
      ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === executeName &&
      node.arguments[0] !== undefined && ts.isIdentifier(node.arguments[0]) && node.arguments[0].text === inputName,
    );
    const returnsExecute = visit(statement.body, (node) =>
      ts.isReturnStatement(node) && node.expression !== undefined &&
      visit(node.expression, (nested) => ts.isCallExpression(nested) && ts.isIdentifier(nested.expression) && nested.expression.text === executeName),
    );
    if (callsExecute && returnsExecute && dryRunPrecedesCall(statement.body, executeName)) {
      return { name: statement.name.text, dryRunChecked: true };
    }
  }
  return { name: executeName, dryRunChecked: false };
}

function operationInputFields(operation: IndependentOperation): Map<string, ZodField> {
  return new Map(operation.inputs.map((input) => [input.name, { type: input.type, required: input.required }]));
}

function fieldsEqual(actual: ReadonlyMap<string, ZodField>, expected: ReadonlyMap<string, ZodField>): boolean {
  return stable([...actual.entries()].sort(([left], [right]) => left.localeCompare(right))) ===
    stable([...expected.entries()].sort(([left], [right]) => left.localeCompare(right)));
}

export function mcpToolContractDiagnostic(
  candidate: SafeCandidate,
  source: string,
  operation: IndependentOperation,
  expectation: McpExpectation,
): StaticContractDiagnostic {
  if (
    expectation.toolName !== operation.name ||
    expectation.sideEffect !== operation.sideEffect ||
    expectation.authentication !== operation.authentication
  ) return staticDiagnostic(false, "MCP_TOOL_NAME_MISMATCH");
  const file = parseJavaScript(source);
  if (file === undefined || !importsResolve(candidate, "mcp-tool/index.mjs", file)) {
    return staticDiagnostic(false, "MCP_LOCAL_IMPORT_INVALID");
  }
  const executeName = importedExecute(file, candidate);
  const tool = registeredTool(file);
  if (executeName === undefined) return staticDiagnostic(false, "MCP_LOCAL_IMPORT_INVALID");
  if (tool === undefined || tool.name !== operation.name) return staticDiagnostic(false, "MCP_TOOL_NAME_MISMATCH");
  if (tool.wrappedInputName !== "") return staticDiagnostic(false, "MCP_INPUT_WRAPPER_FORBIDDEN");
  if (!fieldsEqual(tool.fields, operationInputFields(operation))) {
    return staticDiagnostic(false, "MCP_INPUT_SCHEMA_MISMATCH");
  }
  if (
    tool.annotations === undefined ||
    tool.annotations.readOnlyHint !== (operation.sideEffect === "read") ||
      tool.annotations.destructiveHint !== (operation.sideEffect === "delete") ||
      tool.annotations.idempotentHint !== (operation.sideEffect === "read")
  ) return staticDiagnostic(false, "MCP_ANNOTATIONS_MISMATCH");
  const inputName = callbackInputName(tool.callback, tool.wrappedInputName);
  const invoker = toolInvoker(file, executeName);
  if (inputName === undefined || !callbackContract(tool.callback, invoker.name, inputName, false)) {
    return staticDiagnostic(false, "MCP_HANDLER_INPUT_MISMATCH");
  }
  if (!invoker.dryRunChecked) {
    if (!ts.isBlock(tool.callback.body) || !dryRunPrecedesCall(tool.callback.body, invoker.name)) {
      return staticDiagnostic(false, "MCP_DRY_RUN_GUARD_MISSING");
    }
  }
  const constructsServer = visit(file, (node) => ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "McpServer");
  const constructsTransport = visit(file, (node) => ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "StdioServerTransport");
  const connects = visit(file, (node) => ts.isCallExpression(node) && propertyAccess(node.expression, "connect"));
  if (!constructsServer || !constructsTransport || !connects) {
    return staticDiagnostic(false, "MCP_STDIO_SETUP_MISSING");
  }
  return staticDiagnostic(true, "MATCHED");
}

export function mcpToolContract(
  candidate: SafeCandidate,
  source: string,
  operation: IndependentOperation,
  expectation: McpExpectation,
): boolean {
  return mcpToolContractDiagnostic(candidate, source, operation, expectation).passed;
}

function capabilityInputFields(capability: Capability): Map<string, ZodField> {
  return new Map(capability.inputs.map((input) => [input.name, { type: input.type, required: input.required }]));
}

/** Validates every Tool exposed by the bundle without returning private names in diagnostics. */
export function mcpBundleContractDiagnostic(
  candidate: SafeCandidate,
  source: string,
  bundle: CapabilityBundle,
): StaticContractDiagnostic {
  const file = parseJavaScript(source);
  if (file === undefined || !importsResolve(candidate, "mcp-tool/index.mjs", file)) {
    return staticDiagnostic(false, "MCP_LOCAL_IMPORT_INVALID");
  }
  const { tools, registrationCount } = registeredTools(file);
  const expectedNames = bundle.capabilities.map((capability) => capability.toolName).sort();
  const actualNames = tools.map((tool) => tool.name).sort();
  if (
    registrationCount !== bundle.capabilities.length || tools.length !== registrationCount ||
    new Set(actualNames).size !== actualNames.length || stable(actualNames) !== stable(expectedNames)
  ) return staticDiagnostic(false, "MCP_TOOL_SET_MISMATCH");

  const imported = importedFunctionExports(file, candidate);
  for (const capability of bundle.capabilities) {
    const tool = tools.find((candidate) => candidate.name === capability.toolName);
    const functionName = imported.get(capability.functionExport);
    if (tool === undefined || functionName === undefined) return staticDiagnostic(false, "MCP_FUNCTION_MAPPING_MISMATCH");
    if (tool.wrappedInputName !== "") return staticDiagnostic(false, "MCP_INPUT_WRAPPER_FORBIDDEN");
    if (!fieldsEqual(tool.fields, capabilityInputFields(capability))) {
      return staticDiagnostic(false, "MCP_INPUT_SCHEMA_MISMATCH");
    }
    if (
      tool.annotations === undefined ||
      tool.annotations.readOnlyHint !== (capability.sideEffect === "read") ||
      tool.annotations.destructiveHint !== (capability.sideEffect === "delete") ||
      tool.annotations.idempotentHint !== (capability.sideEffect === "read")
    ) return staticDiagnostic(false, "MCP_ANNOTATIONS_MISMATCH");
    const inputName = callbackInputName(tool.callback, tool.wrappedInputName);
    const invoker = toolInvoker(file, functionName);
    if (inputName === undefined || !callbackContract(tool.callback, invoker.name, inputName, false)) {
      return staticDiagnostic(false, "MCP_FUNCTION_MAPPING_MISMATCH");
    }
    if (!invoker.dryRunChecked && (
      !ts.isBlock(tool.callback.body) || !dryRunPrecedesCall(tool.callback.body, invoker.name)
    )) return staticDiagnostic(false, "MCP_DRY_RUN_GUARD_MISSING");
  }

  const constructsServer = visit(file, (node) =>
    ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "McpServer",
  );
  const constructsTransport = visit(file, (node) =>
    ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "StdioServerTransport",
  );
  const connects = visit(file, (node) => ts.isCallExpression(node) && propertyAccess(node.expression, "connect"));
  if (!constructsServer || !constructsTransport || !connects) {
    return staticDiagnostic(false, "MCP_STDIO_SETUP_MISSING");
  }
  return staticDiagnostic(true, "MATCHED");
}

export function mcpBundleContract(
  candidate: SafeCandidate,
  source: string,
  bundle: CapabilityBundle,
): boolean {
  return mcpBundleContractDiagnostic(candidate, source, bundle).passed;
}

function section(markdown: string, headings: readonly string[]): string | undefined {
  const alternatives = headings.map((heading) => heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const match = new RegExp(`^##\\s+(?:${alternatives})\\s*$`, "im").exec(markdown);
  if (match === null) return undefined;
  const start = match.index + match[0].length;
  const next = /^##\s+/m.exec(markdown.slice(start));
  return markdown.slice(start, next === null ? undefined : start + next.index);
}

function skillInputContract(inputsSection: string, operation: IndependentOperation): boolean {
  const lines = inputsSection.split(/\r?\n/);
  return operation.inputs.every((input) => {
    const line = lines.find((candidate) => candidate.includes(`\`${input.name}\``));
    if (line === undefined || !line.toLowerCase().includes(input.type)) return false;
    return input.required
      ? /\brequired\b/i.test(line) || line.includes("必填") || line.includes("是")
      : /\boptional\b/i.test(line) || line.includes("可选") || line.includes("否");
  });
}

function noAutomaticRetry(markdown: string): boolean {
  return /(?:do not|don't|never|must not)[^\n.]{0,80}(?:automatically\s+)?retry/i.test(markdown) ||
    /(?:不得|禁止|不要)[^\n。]{0,40}(?:自动)?重试/.test(markdown);
}

export function skillContractDiagnostic(
  markdown: string,
  operation: IndependentOperation,
  expectation: McpExpectation,
): StaticContractDiagnostic {
  if (operation.name !== expectation.toolName || operation.sideEffect !== expectation.sideEffect) {
    return staticDiagnostic(false, "SKILL_TOOL_MISMATCH");
  }
  const frontmatter = /^---\r?\nname:\s*["']?([a-z][a-z0-9-]*)["']?\r?\ndescription:\s*[^\r\n]+\r?\n---\r?\n/s.exec(markdown);
  if (frontmatter === null || !/[\u3400-\u9fff]/u.test(markdown)) {
    return staticDiagnostic(false, "SKILL_FRONTMATTER_INVALID");
  }
  const tool = section(markdown, ["工具", "Tool"]);
  const inputs = section(markdown, ["输入", "Inputs"]);
  const workflow = section(markdown, ["工作流", "Workflow"]);
  const output = section(markdown, ["输出", "Output"]);
  const failureHandling = section(markdown, ["失败处理", "Failure handling"]);
  const safety = section(markdown, ["安全", "Safety"]);
  if (tool === undefined || !tool.includes(`\`${operation.name}\``)) return staticDiagnostic(false, "SKILL_TOOL_MISMATCH");
  if (inputs === undefined || !skillInputContract(inputs, operation)) return staticDiagnostic(false, "SKILL_INPUTS_MISMATCH");
  if (workflow === undefined) return staticDiagnostic(false, "SKILL_WORKFLOW_MISSING");
  if (output === undefined || operation.successRule.requiredOutputPaths.some((path) => !output.includes(`\`${path.at(-1)}\``))) {
    return staticDiagnostic(false, "SKILL_OUTPUT_MISMATCH");
  }
  if (failureHandling === undefined || !/fail|error|invalid|失败|错误|无效/i.test(failureHandling)) {
    return staticDiagnostic(false, "SKILL_FAILURE_HANDLING_MISSING");
  }
  if (safety === undefined) return staticDiagnostic(false, "SKILL_SIDE_EFFECT_MISMATCH");
  const normalizedSafety = `${workflow}\n${safety}`.toLowerCase();
  if (!normalizedSafety.includes("dry-run") && !normalizedSafety.includes("dry run") && !`${workflow}\n${safety}`.includes("试运行")) {
    return staticDiagnostic(false, "SKILL_DRY_RUN_MISSING");
  }
  if (operation.sideEffect === "read") {
    return normalizedSafety.includes("read-only") || safety.includes("只读")
      ? staticDiagnostic(true, "MATCHED")
      : staticDiagnostic(false, "SKILL_SIDE_EFFECT_MISMATCH");
  }
  const sideEffectTerms: Record<Exclude<IndependentOperation["sideEffect"], "read">, readonly string[]> = {
    create: ["create", "创建"],
    update: ["update", "更新"],
    delete: ["delete", "删除"],
  };
  const effectPresent = sideEffectTerms[operation.sideEffect].some((term) => normalizedSafety.includes(term) || safety.includes(term));
  const confirmationPresent = normalizedSafety.includes("confirm") || safety.includes("确认") || workflow.includes("确认");
  if (!effectPresent) return staticDiagnostic(false, "SKILL_SIDE_EFFECT_MISMATCH");
  if (!confirmationPresent) return staticDiagnostic(false, "SKILL_CONFIRMATION_MISSING");
  if (!noAutomaticRetry(`${failureHandling}\n${safety}`)) return staticDiagnostic(false, "SKILL_NO_RETRY_MISSING");
  return staticDiagnostic(true, "MATCHED");
}

export function skillContract(
  markdown: string,
  operation: IndependentOperation,
  expectation: McpExpectation,
): boolean {
  return skillContractDiagnostic(markdown, operation, expectation).passed;
}

function mentionsAllCapabilityInputs(markdown: string, bundle: CapabilityBundle): boolean {
  return bundle.capabilities.every((capability) =>
    capability.inputs.every((input) => markdown.includes(`\`${input.name}\``)),
  );
}

function isGuidanceSkill(workflow: string): boolean {
  const freelyComposable = /(?:按需|自由|自行|灵活).{0,32}(?:选择|组合|调用|使用)|(?:选择|组合|调用|使用).{0,32}(?:按需|自由|自行|灵活)/s.test(workflow);
  const explicitlyPartial = /(?:无需|不必|不需要|不要求|不得|禁止).{0,48}(?:每次|始终|一律)?.{0,24}(?:完整|全部|所有).{0,20}(?:链路|调用链|流程|工具|能力)/s.test(workflow);
  const forcesCompleteChain = /(?:每次|始终|一律).{0,20}(?:必须|需要|应当).{0,32}(?:完整|全部|所有)|(?:必须|务必).{0,20}(?:依次|顺序).{0,24}(?:全部|所有)/s.test(workflow);
  return freelyComposable && explicitlyPartial && !forcesCompleteChain;
}

/** Validates a Chinese, guidance-oriented Skill for all Tools in a capability bundle. */
export function skillBundleContractDiagnostic(
  markdown: string,
  bundle: CapabilityBundle,
): StaticContractDiagnostic {
  const frontmatter = /^---\r?\nname:\s*["']?([a-z][a-z0-9-]*)["']?\r?\ndescription:\s*([^\r\n]+)\r?\n---\r?\n/s.exec(markdown);
  if (frontmatter === null || !/[\u3400-\u9fff]/u.test(frontmatter[2] ?? "")) {
    return staticDiagnostic(false, "SKILL_FRONTMATTER_INVALID");
  }
  const tools = section(markdown, ["工具", "Tools", "Tool"]);
  const inputsOrRouting = section(markdown, ["输入", "Inputs", "能力路由", "输入与能力路由", "Capability routing"]);
  const workflow = section(markdown, ["工作流", "Workflow"]);
  const output = section(markdown, ["输出", "Output"]);
  const failureHandling = section(markdown, ["失败处理", "Failure handling"]);
  const safety = section(markdown, ["安全", "Safety"]);
  if (tools === undefined || bundle.capabilities.some((capability) => !tools.includes(`\`${capability.toolName}\``))) {
    return staticDiagnostic(false, "SKILL_TOOL_SET_MISMATCH");
  }
  if (inputsOrRouting === undefined || !mentionsAllCapabilityInputs(inputsOrRouting, bundle)) {
    return staticDiagnostic(false, "SKILL_CAPABILITY_ROUTING_MISMATCH");
  }
  if (workflow === undefined) return staticDiagnostic(false, "SKILL_WORKFLOW_MISSING");
  if (!isGuidanceSkill(workflow)) return staticDiagnostic(false, "SKILL_FREE_COMBINATION_MISSING");
  if (
    output === undefined || bundle.capabilities.some((capability) =>
      capability.successRule.requiredOutputPaths.some((requiredPath) => !output.includes(`\`${requiredPath.at(-1)}\``)),
    )
  ) return staticDiagnostic(false, "SKILL_OUTPUT_MISMATCH");
  if (failureHandling === undefined || !/fail|error|invalid|失败|错误|无效/i.test(failureHandling)) {
    return staticDiagnostic(false, "SKILL_FAILURE_HANDLING_MISSING");
  }
  if (safety === undefined) return staticDiagnostic(false, "SKILL_SIDE_EFFECT_MISMATCH");
  const safetyContext = `${workflow}\n${failureHandling}\n${safety}`;
  const normalizedSafety = safetyContext.toLowerCase();
  if (!normalizedSafety.includes("dry-run") && !normalizedSafety.includes("dry run") && !safetyContext.includes("试运行")) {
    return staticDiagnostic(false, "SKILL_DRY_RUN_MISSING");
  }
  const writeEffects = new Set(bundle.capabilities
    .map((capability) => capability.sideEffect)
    .filter((effect): effect is Exclude<Capability["sideEffect"], "read"> => effect !== "read"));
  if (writeEffects.size === 0) {
    return normalizedSafety.includes("read-only") || safety.includes("只读")
      ? staticDiagnostic(true, "MATCHED")
      : staticDiagnostic(false, "SKILL_SIDE_EFFECT_MISMATCH");
  }
  const sideEffectTerms: Record<Exclude<Capability["sideEffect"], "read">, readonly string[]> = {
    create: ["create", "创建"],
    update: ["update", "更新"],
    delete: ["delete", "删除"],
  };
  if ([...writeEffects].some((effect) =>
    !sideEffectTerms[effect].some((term) => normalizedSafety.includes(term) || safety.includes(term)),
  )) return staticDiagnostic(false, "SKILL_SIDE_EFFECT_MISMATCH");
  if (!normalizedSafety.includes("confirm") && !safetyContext.includes("确认")) {
    return staticDiagnostic(false, "SKILL_CONFIRMATION_MISSING");
  }
  if (!noAutomaticRetry(`${failureHandling}\n${safety}`)) {
    return staticDiagnostic(false, "SKILL_NO_RETRY_MISSING");
  }
  return staticDiagnostic(true, "MATCHED");
}

export function skillBundleContract(markdown: string, bundle: CapabilityBundle): boolean {
  return skillBundleContractDiagnostic(markdown, bundle).passed;
}

function inputFieldMatches(field: string, inputName: string): boolean {
  return field.split(".").includes(inputName);
}

function normalizedDraftMappings(steps: readonly DraftStep[]): unknown {
  return steps
    .slice()
    .sort((left, right) => left.order - right.order)
    .map((step) => ({
      stepId: step.stepId,
      method: step.method,
      mappings: step.inputMappings
        .map((mapping) => ({
          inputName: mapping.inputName,
          target: mapping.target,
          path: mapping.targetPath.split(".").filter(Boolean),
        }))
        .sort((left, right) => stable(left).localeCompare(stable(right))),
    }));
}

function normalizedOperationInputMappings(operation: IndependentOperation): unknown {
  return operation.steps.map((step) => ({
    stepId: step.stepId,
    method: step.method,
    mappings: step.bindings
      .filter((binding) => binding.source.kind === "input")
      .map((binding) => ({
        inputName: binding.source.kind === "input" ? binding.source.inputName : "",
        target: binding.location,
        path: binding.path,
      }))
      .sort((left, right) => stable(left).localeCompare(stable(right))),
  }));
}

function priorResponseProvenanceMatches(
  operation: IndependentOperation,
  provenance: readonly DraftProvenance[],
): boolean {
  const expected: Array<{
    field: string;
    sourceDetail: string;
    sourceEvidenceRefs: readonly string[];
    currentEvidenceRefs: readonly string[];
  }> = [];
  for (const step of operation.steps) {
    const segments = new URL(step.url).pathname.split("/").filter(Boolean).map((segment) => decodeURIComponent(segment));
    for (const binding of step.bindings) {
      if (binding.source.kind !== "prior_response") continue;
      let targetPath: string;
      if (binding.location === "path") {
        const placeholder = `{${binding.path.join(".")}}`;
        const segmentIndex = segments.indexOf(placeholder);
        if (segmentIndex < 0) return false;
        targetPath = String(segmentIndex);
      } else {
        targetPath = binding.path.join(".");
        if (targetPath.length === 0) return false;
      }
      const sourceStepId = binding.source.stepId;
      const pointer = `/${binding.source.path.map((segment) => segment.replaceAll("~", "~0").replaceAll("/", "~1")).join("/")}`;
      expected.push({
        field: `requestChain.${step.stepId}.${binding.location}.${targetPath}`,
        sourceDetail: `prior_response:${sourceStepId}:${pointer}`,
        sourceEvidenceRefs: operation.steps.find((candidate) => candidate.stepId === sourceStepId)?.evidenceRefs ?? [],
        currentEvidenceRefs: step.evidenceRefs,
      });
    }
  }
  const actual = provenance.filter((item) => item.source === "prior_response");
  if (actual.length !== expected.length) return false;
  return expected.every((item) => {
    const match = actual.find((candidate) => candidate.field === item.field && candidate.sourceDetail === item.sourceDetail);
    return match !== undefined &&
      item.sourceEvidenceRefs.some((ref) => match.evidenceRefs.includes(ref)) &&
      item.currentEvidenceRefs.some((ref) => match.evidenceRefs.includes(ref));
  });
}

function hasStaticTarget(operation: IndependentOperation, field: string): boolean {
  const match = /^requestChain\.([A-Za-z][A-Za-z0-9_-]*)\.(path|query|header|body)\.(.+)$/.exec(field);
  if (match === null) return false;
  const [, stepId, target, targetPath] = match;
  const step = operation.steps.find((candidate) => candidate.stepId === stepId);
  if (step === undefined || targetPath === undefined) return false;
  const pathSegments = targetPath.split(".").filter(Boolean);
  if (step.bindings.some((binding) => binding.location === target && stable(binding.path) === stable(pathSegments))) return false;
  if (target === "query") return new URL(step.url).searchParams.has(pathSegments.join("."));
  if (target === "header") return Object.keys(step.headers).some((name) => name.toLowerCase() === targetPath.toLowerCase());
  if (target === "path") {
    const segment = new URL(step.url).pathname.split("/").filter(Boolean)[Number(targetPath)];
    return segment !== undefined && !/^\{[^}]+\}$/.test(decodeURIComponent(segment));
  }
  let cursor = step.bodyTemplate;
  for (const segment of pathSegments) {
    if (typeof cursor !== "object" || cursor === null || !(segment in cursor)) return false;
    cursor = (cursor as Record<string, unknown>)[segment];
  }
  return cursor !== undefined;
}

export function sourceProvenanceContract(
  operation: IndependentOperation,
  draft: Readonly<{
    inputs: readonly DraftInput[];
    provenance: readonly DraftProvenance[];
    requestChain: readonly DraftStep[];
  }>,
): boolean {
  if (new Set(draft.provenance.map((item) => item.field)).size !== draft.provenance.length) return false;
  const draftInputs = draft.inputs
    .map(({ name, valueType, required }) => ({ name, type: valueType, required }))
    .sort((left, right) => left.name.localeCompare(right.name));
  const operationInputs = operation.inputs
    .map(({ name, type, required }) => ({ name, type, required }))
    .sort((left, right) => left.name.localeCompare(right.name));
  if (stable(draftInputs) !== stable(operationInputs)) return false;
  if (stable(normalizedDraftMappings(draft.requestChain)) !== stable(normalizedOperationInputMappings(operation))) return false;
  const allInputBindings = operation.steps.flatMap((step) => step.bindings).filter((binding) => binding.source.kind === "input");
  if (operation.inputs.some((input) => !allInputBindings.some((binding) => binding.source.kind === "input" && binding.source.inputName === input.name))) {
    return false;
  }
  for (const input of operation.inputs) {
    const matching = draft.provenance.filter((item) => inputFieldMatches(item.field, input.name));
    if (matching.length !== 1 || !["provided", "context"].includes(matching[0]!.source)) return false;
    if (!matching[0]!.evidenceRefs.some((ref) => input.evidenceRefs.includes(ref))) return false;
  }
  for (const item of draft.provenance) {
    if (item.source === "provided" || item.source === "context") {
      if (!operation.inputs.some((input) => inputFieldMatches(item.field, input.name))) return false;
      if (item.sourceDetail.startsWith("prior_response:")) return false;
    }
    if (item.source === "constant") {
      if (!hasStaticTarget(operation, item.field)) return false;
      const stepId = /^requestChain\.([A-Za-z][A-Za-z0-9_-]*)\./.exec(item.field)?.[1];
      const step = operation.steps.find((candidate) => candidate.stepId === stepId);
      if (step === undefined || !step.evidenceRefs.some((ref) => item.evidenceRefs.includes(ref))) return false;
    }
  }
  return priorResponseProvenanceMatches(operation, draft.provenance);
}
