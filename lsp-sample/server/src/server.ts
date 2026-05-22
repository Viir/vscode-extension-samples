/* --------------------------------------------------------------------------------------------
 * Copyright (c) Microsoft Corporation. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 * ------------------------------------------------------------------------------------------ */
import {
	createConnection,
	TextDocuments,
	Diagnostic,
	DiagnosticSeverity,
	ProposedFeatures,
	InitializeParams,
	DidChangeConfigurationNotification,
	CompletionItem,
	CompletionItemKind,
	TextDocumentPositionParams,
	TextDocumentSyncKind,
	InitializeResult,
	DocumentDiagnosticReportKind,
	type DocumentDiagnosticReport
} from 'vscode-languageserver/node';

import {
	TextDocument
} from 'vscode-languageserver-textdocument';

// Create a connection for the server, using Node's IPC as a transport.
// Also include all preview / proposed LSP features.
const connection = createConnection(ProposedFeatures.all);

// Create a simple text document manager.
const documents = new TextDocuments(TextDocument);

let hasConfigurationCapability = false;
let hasWorkspaceFolderCapability = false;
let hasDiagnosticRelatedInformationCapability = false;

connection.onInitialize((params: InitializeParams) => {
	const capabilities = params.capabilities;

	// Does the client support the `workspace/configuration` request?
	// If not, we fall back using global settings.
	hasConfigurationCapability = !!(
		capabilities.workspace && !!capabilities.workspace.configuration
	);
	hasWorkspaceFolderCapability = !!(
		capabilities.workspace && !!capabilities.workspace.workspaceFolders
	);
	hasDiagnosticRelatedInformationCapability = !!(
		capabilities.textDocument &&
		capabilities.textDocument.publishDiagnostics &&
		capabilities.textDocument.publishDiagnostics.relatedInformation
	);

	const result: InitializeResult = {
		capabilities: {
			textDocumentSync: TextDocumentSyncKind.Incremental,
			// Tell the client that this server supports code completion.
			completionProvider: {
				resolveProvider: true
			},
			diagnosticProvider: {
				interFileDependencies: false,
				workspaceDiagnostics: false
			}
		}
	};
	if (hasWorkspaceFolderCapability) {
		result.capabilities.workspace = {
			workspaceFolders: {
				supported: true
			}
		};
	}
	return result;
});

connection.onInitialized(() => {
	if (hasConfigurationCapability) {
		// Register for all configuration changes.
		connection.client.register(DidChangeConfigurationNotification.type, undefined);
	}
	if (hasWorkspaceFolderCapability) {
		connection.workspace.onDidChangeWorkspaceFolders(_event => {
			connection.console.log('Workspace folder change event received.');
		});
	}
});

// The example settings
interface ExampleSettings {
	maxNumberOfProblems: number;
}

// The global settings, used when the `workspace/configuration` request is not supported by the client.
// Please note that this is not the case when using this server with the client provided in this example
// but could happen with other clients.
const defaultSettings: ExampleSettings = { maxNumberOfProblems: 1000 };
let globalSettings: ExampleSettings = defaultSettings;

// Cache the settings of all open documents
const documentSettings = new Map<string, Thenable<ExampleSettings>>();

connection.onDidChangeConfiguration(change => {
	if (hasConfigurationCapability) {
		// Reset all cached document settings
		documentSettings.clear();
	} else {
		globalSettings = (
			(change.settings.languageServerExample || defaultSettings)
		);
	}
	// Refresh the diagnostics since the `maxNumberOfProblems` could have changed.
	// We could optimize things here and re-fetch the setting first can compare it
	// to the existing setting, but this is out of scope for this example.
	connection.languages.diagnostics.refresh();
});

function getDocumentSettings(resource: string): Thenable<ExampleSettings> {
	if (!hasConfigurationCapability) {
		return Promise.resolve(globalSettings);
	}
	let result = documentSettings.get(resource);
	if (!result) {
		result = connection.workspace.getConfiguration({
			scopeUri: resource,
			section: 'languageServerExample'
		});
		documentSettings.set(resource, result);
	}
	return result;
}

// Only keep settings for open documents
documents.onDidClose(e => {
	documentSettings.delete(e.document.uri);
});


connection.languages.diagnostics.on(async (params) => {
	const document = documents.get(params.textDocument.uri);
	if (document !== undefined) {
		return {
			kind: DocumentDiagnosticReportKind.Full,
			items: await validateTextDocument(document)
		} satisfies DocumentDiagnosticReport;
	} else {
		// We don't know the document. We can either try to read it from disk
		// or we don't report problems for it.
		return {
			kind: DocumentDiagnosticReportKind.Full,
			items: []
		} satisfies DocumentDiagnosticReport;
	}
});

// The content of a text document has changed. This event is emitted
// when the text document first opened or when its content has changed.
documents.onDidChangeContent(change => {
	validateTextDocument(change.document);
});

async function validateTextDocument(textDocument: TextDocument): Promise<Diagnostic[]> {
	// Elm-specific demo: showcase diagnostics with multiple locations
	// (LSP `relatedInformation`) inspired by the elm-review
	// `Rule.errorWithMultipleRanges` feature request.
	if (textDocument.uri.endsWith('.elm')) {
		return validateElmDocument(textDocument);
	}

	// In this simple example we get the settings for every validate run.
	const settings = await getDocumentSettings(textDocument.uri);

	// The validator creates diagnostics for all uppercase words length 2 and more
	const text = textDocument.getText();
	const pattern = /\b[A-Z]{2,}\b/g;
	let m: RegExpExecArray | null;

	let problems = 0;
	const diagnostics: Diagnostic[] = [];
	while ((m = pattern.exec(text)) && problems < settings.maxNumberOfProblems) {
		problems++;
		const diagnostic: Diagnostic = {
			severity: DiagnosticSeverity.Warning,
			range: {
				start: textDocument.positionAt(m.index),
				end: textDocument.positionAt(m.index + m[0].length)
			},
			message: `${m[0]} is all uppercase.`,
			source: 'ex'
		};
		if (hasDiagnosticRelatedInformationCapability) {
			diagnostic.relatedInformation = [
				{
					location: {
						uri: textDocument.uri,
						range: Object.assign({}, diagnostic.range)
					},
					message: 'Spelling matters'
				},
				{
					location: {
						uri: textDocument.uri,
						range: Object.assign({}, diagnostic.range)
					},
					message: 'Particularly for names'
				}
			];
		}
		diagnostics.push(diagnostic);
	}
	return diagnostics;
}

/**
 * Locate the (first) range of a declaration name like `declAlfa`, `declBeta`,
 * etc., inside the given document. Returns `undefined` if the name is not
 * found. A fallback range at the start of the document is provided by the
 * caller when needed so that diagnostics still surface in the UI.
 */
function findDeclRange(textDocument: TextDocument, name: string) {
	const text = textDocument.getText();
	const idx = text.indexOf(name);
	if (idx < 0) {
		return undefined;
	}
	return {
		start: textDocument.positionAt(idx),
		end: textDocument.positionAt(idx + name.length)
	};
}

/**
 * Build a sibling URI in the same directory as `uri`, e.g.
 * `file:///x/y/Foo.elm` + `Bar.elm` → `file:///x/y/Bar.elm`.
 */
function siblingUri(uri: string, fileName: string): string {
	const slash = uri.lastIndexOf('/');
	if (slash < 0) {
		return uri;
	}
	return uri.substring(0, slash + 1) + fileName;
}

function validateElmDocument(textDocument: TextDocument): Diagnostic[] {
	const uri = textDocument.uri;
	const fallbackRange = {
		start: textDocument.positionAt(0),
		end: textDocument.positionAt(0)
	};

	const rangeOf = (name: string) =>
		findDeclRange(textDocument, name) ?? fallbackRange;

	if (uri.endsWith('DemoSameFile.elm')) {
		// Diagnostic #1: only a primary range, no related locations.
		const first: Diagnostic = {
			severity: DiagnosticSeverity.Warning,
			range: rangeOf('declAlfa'),
			message: 'declAlfa: single-location diagnostic (primary range only).',
			source: 'elm-review-demo'
		};

		// Diagnostic #2: primary range plus two additional related locations
		// in the *same* file.
		const second: Diagnostic = {
			severity: DiagnosticSeverity.Warning,
			range: rangeOf('declBeta'),
			message:
				'declBeta is inconsistent with the related declarations below.',
			source: 'elm-review-demo'
		};
		if (hasDiagnosticRelatedInformationCapability) {
			second.relatedInformation = [
				{
					location: { uri, range: rangeOf('declGamma') },
					message: 'Related: declGamma uses a different shape here.'
				},
				{
					location: { uri, range: rangeOf('declDelta') },
					message: 'Related: declDelta uses yet another shape here.'
				}
			];
		}

		return [first, second];
	}

	if (uri.endsWith('DemoOtherFile.elm')) {
		// One diagnostic whose related locations live in *other* files in
		// the same directory.
		const diagnostic: Diagnostic = {
			severity: DiagnosticSeverity.Warning,
			range: rangeOf('declAlfa'),
			message:
				'declAlfa is called with conflicting types across modules. See related locations.',
			source: 'elm-review-demo'
		};
		if (hasDiagnosticRelatedInformationCapability) {
			const otherA = siblingUri(uri, 'OtherFileA.elm');
			const otherB = siblingUri(uri, 'OtherFileB.elm');
			const otherADoc = documents.get(otherA);
			const otherBDoc = documents.get(otherB);
			const rangeInOther = (
				doc: TextDocument | undefined,
				name: string
			) => (doc ? findDeclRange(doc, name) : undefined) ?? {
				start: { line: 0, character: 0 },
				end: { line: 0, character: 0 }
			};
			diagnostic.relatedInformation = [
				{
					location: {
						uri: otherA,
						range: rangeInOther(otherADoc, 'declBeta')
					},
					message: 'Related: declBeta in OtherFileA.elm calls it as Int.'
				},
				{
					location: {
						uri: otherB,
						range: rangeInOther(otherBDoc, 'declGamma')
					},
					message:
						'Related: declGamma in OtherFileB.elm calls it as String.'
				}
			];
		}
		return [diagnostic];
	}

	// Generic .elm file: emit one diagnostic on declAlfa if it exists.
	const primary = findDeclRange(textDocument, 'declAlfa');
	if (!primary) {
		return [];
	}
	return [
		{
			severity: DiagnosticSeverity.Information,
			range: primary,
			message:
				'declAlfa found. Rename the file to end with DemoSameFile.elm or DemoOtherFile.elm to see multi-location diagnostics.',
			source: 'elm-review-demo'
		}
	];
}

connection.onDidChangeWatchedFiles(_change => {
	// Monitored files have change in VSCode
	connection.console.log('We received a file change event');
});

// This handler provides the initial list of the completion items.
connection.onCompletion(
	(_textDocumentPosition: TextDocumentPositionParams): CompletionItem[] => {
		// The pass parameter contains the position of the text document in
		// which code complete got requested. For the example we ignore this
		// info and always provide the same completion items.
		return [
			{
				label: 'TypeScript',
				kind: CompletionItemKind.Text,
				data: 1
			},
			{
				label: 'JavaScript',
				kind: CompletionItemKind.Text,
				data: 2
			}
		];
	}
);

// This handler resolves additional information for the item selected in
// the completion list.
connection.onCompletionResolve(
	(item: CompletionItem): CompletionItem => {
		if (item.data === 1) {
			item.detail = 'TypeScript details';
			item.documentation = 'TypeScript documentation';
		} else if (item.data === 2) {
			item.detail = 'JavaScript details';
			item.documentation = 'JavaScript documentation';
		}
		return item;
	}
);

// Make the text document manager listen on the connection
// for open, change and close text document events
documents.listen(connection);

// Listen on the connection
connection.listen();
