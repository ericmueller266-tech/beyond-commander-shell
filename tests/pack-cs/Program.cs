using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using System.Text;

// Rename by bound symbol, not by spelling. Preserve external, generated and reflective contracts.
var dir = Path.GetFullPath(args[0]);
var options = new CSharpParseOptions(LanguageVersion.Latest,
    preprocessorSymbols: File.ReadAllLines(Path.Combine(dir,"defines.txt")).Where(SyntaxFacts.IsValidIdentifier));
var trees = File.ReadLines(Path.Combine(dir,"sources.txt")).Select(p =>
    CSharpSyntaxTree.ParseText(File.ReadAllText(p), options, p, Encoding.UTF8)).ToArray();
var refs = File.ReadLines(Path.Combine(dir,"refs.txt")).Select(p => MetadataReference.CreateFromFile(p));
var app = CSharpCompilation.Create("BeyondShell", trees, refs,
    new CSharpCompilationOptions(OutputKind.WindowsApplication,allowUnsafe:true));
var error = app.GetDiagnostics().FirstOrDefault(x => x.Severity==DiagnosticSeverity.Error);
if(error!=null) throw new Exception(error.ToString());
var names = new Dictionary<ISymbol,string>(SymbolEqualityComparer.Default);
var reserved = new HashSet<string>();
var models = trees.Select(t=>app.GetSemanticModel(t)).ToArray();
foreach(var m in models){
    var root=m.SyntaxTree.GetRoot();
    foreach(var t in root.DescendantTokens()){
        if(t.IsKind(SyntaxKind.StringLiteralToken))reserved.Add("keep:"+t.ValueText);
        if(t.IsKind(SyntaxKind.IdentifierToken))reserved.Add(t.ValueText);
    }
    foreach(var call in root.DescendantNodes().OfType<InvocationExpressionSyntax>())
        if(call.Expression is IdentifierNameSyntax { Identifier.ValueText:"nameof" })
            foreach(var n in call.DescendantNodes().OfType<SimpleNameSyntax>()) reserved.Add("keep:"+n.Identifier.ValueText);
}
int counter=0;
foreach(var m in models){
    foreach(var method in m.SyntaxTree.GetRoot().DescendantNodes().OfType<MethodDeclarationSyntax>()){
        var s=m.GetDeclaredSymbol(method);
        if(s is not { DeclaredAccessibility:Accessibility.Private, IsStatic:true, MethodKind:MethodKind.Ordinary } ||
           s.IsExtern || s.IsPartialDefinition || s.PartialDefinitionPart!=null || s.IsExtensionMethod ||
           s.Name=="Main" || s.GetAttributes().Length>0 || reserved.Contains("keep:"+s.Name) ||
           s.ContainingType.GetMembers(s.Name).Length!=1) continue;
        string id;
        do { id="_m"+(++counter).ToString("x"); } while(!reserved.Add(id));
        names.Add(s,id);
    }
}
if(names.Count<100)throw new Exception("Unexpectedly few eligible methods");
var paths=new List<string>();
foreach(var m in models){
    var root=m.SyntaxTree.GetRoot();
    var changes=new Dictionary<SyntaxToken,string>();
    foreach(var node in root.DescendantNodes()){
        if(node is MethodDeclarationSyntax d && names.TryGetValue(m.GetDeclaredSymbol(d)!,out var id))changes[d.Identifier]=id;
        if(node is SimpleNameSyntax n && m.GetSymbolInfo(n).Symbol is IMethodSymbol s &&
           names.TryGetValue(s.OriginalDefinition,out var replacement))changes[n.Identifier]=replacement;
    }
    var rewritten=root.ReplaceTokens(changes.Keys,(a,b)=>SyntaxFactory.Identifier(a.LeadingTrivia,changes[a],a.TrailingTrivia));
    var path=Path.Combine(dir,paths.Count+".cs");
    File.WriteAllText(path,rewritten.ToFullString(),Encoding.UTF8);
    paths.Add(path);
}
File.WriteAllLines(Path.Combine(dir,"outputs.txt"),paths);
Console.WriteLine($"Release build renamed {names.Count} private static methods");
