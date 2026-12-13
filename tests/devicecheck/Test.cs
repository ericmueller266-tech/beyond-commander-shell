using BeyondShell;

{
    if(!TrustedUi.IsPage("https://beyond.ui/index.html","index.html")||
       new[]{"https://beyond.ui/other.html","https://beyond.ui:434/index.html","https://example.org/index.html",
       "https://beyond.ui/index.html.extra","http://beyond.ui/index.html"}.Any(url=>TrustedUi.IsPage(url,"index.html")))
        throw new Exception("Untrusted document reached the workbench");
    var assembly=System.Reflection.Emit.AssemblyBuilder.DefineDynamicAssembly(new("UiFixture"),System.Reflection.Emit.AssemblyBuilderAccess.Run);
    var ctor=typeof(System.Reflection.AssemblyMetadataAttribute).GetConstructor([typeof(string),typeof(string)]);
    string dir=Directory.CreateTempSubdirectory("CommanderUiFixture-").FullName;
    try{
        foreach(var name in new[]{"index.html","menu.html","app.js"}){
            byte[] bytes=System.Text.Encoding.UTF8.GetBytes(name);
            File.WriteAllBytes(Path.Combine(dir,name),bytes);
            assembly.SetCustomAttribute(new System.Reflection.Emit.CustomAttributeBuilder(ctor,
                ["Beyond.Ui/"+name,Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(bytes))]));
        }
        TrustedUi.Verify(dir,assembly);
        File.WriteAllText(Path.Combine(dir,"app.js"),"changed fixture");
        try{TrustedUi.Verify(dir,assembly);throw new Exception("Modified UI accepted");}catch(InvalidDataException){}
        File.Delete(Path.Combine(dir,"app.js"));
        try{TrustedUi.Verify(dir,assembly);throw new Exception("Missing UI accepted");}catch(FileNotFoundException){}
    }finally{Directory.Delete(dir,true);}
    Console.WriteLine("PASS UI integrity");
}
foreach(uint dpi in new uint[]{96,120,144,192}){
    foreach(int top in new[]{0,24,48,72}){
        if(BrowserRegion.SignalTop(0,600+top,600.1,dpi)!=top || BrowserRegion.SignalTop(top,600,600,dpi)!=top)
            throw new Exception("Signal menu bounds");
        nint mask=BrowserRegion.Create(0,top,900,600+top,16);
        try {
            if(mask==0||Contains(mask,0,top)||Contains(mask,450,top-1)||!Contains(mask,450,top)||!Contains(mask,450,599+top))
                throw new Exception("Signal rounded frame clipping");
        } finally { if(mask!=0)DeleteObject(mask); }
    }
    if(BrowserRegion.SignalTop(0,700,100,dpi)!=null)throw new Exception("Unstable renderer size");
}
Console.WriteLine("PASS Signal desktop menu bounds and rounded corners");
foreach(int radius in new[]{0,10,16,24,32}){
    nint region=BrowserRegion.Create(6,100,810,650,radius);
    try {
        if(region==0 || Contains(region,6,100)!=(radius==0) || Contains(region,809,649)!=(radius==0)
           || Contains(region,409,99) || Contains(region,810,370) || Contains(region,409,650)
           || !Contains(region,409,100) || !Contains(region,809,370) || !Contains(region,409,649))
            throw new Exception("Unexpected native browser bounds, radius "+radius);
    } finally { if(region!=0) DeleteObject(region); }
}
Console.WriteLine("PASS native rounded browser regions");
[System.Runtime.InteropServices.DllImport("gdi32.dll",EntryPoint="PtInRegion")]
static extern bool Contains(nint region,int x,int y);
[System.Runtime.InteropServices.DllImport("gdi32.dll")]
static extern bool DeleteObject(nint region);

namespace BeyondShell {
    static class Log { public static void Write(params object[] args) {} }
    static class BrandDialog {
        public static DialogResult Show(string m,string c,MessageBoxButtons b=0,MessageBoxIcon i=0,MessageBoxDefaultButton d=0,string[] labels=null)=>DialogResult.Cancel;
    }
}
