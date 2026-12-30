"""Generate a test-only target in a disposable copy, leaving the IPA project untouched."""
from pathlib import Path
import shutil

root = Path('build/sim')
project = root/'VRFlow.xcodeproj'
shutil.copy('ios/Simulator/SmokeTests.swift', root)
app = root/'VRFlow/VRFlowApp.swift'
original = app.read_text()
hook = '.tint(mint)'
assert original.count(hook) == 1
app.write_text(original.replace(hook, hook + '''
        .task {
            guard ProcessInfo.processInfo.arguments.contains("--fixture") else { return }
            try? await Task.sleep(for: .milliseconds(500))
            let movie = ProcessInfo.processInfo.arguments.contains("--8k") ? "wide" : "stereo"
            if let url = Bundle.main.url(forResource: movie, withExtension: "mp4") {
                model.open(url)
            }
        }'''))
pbx = project/'project.pbxproj'
s = pbx.read_text()
def key(n):
    return f'{n:024X}'
def obj(i, kind, body):
    return '    '+key(i)+' = { isa = '+kind+'; '+body+' };\n'
extra = obj(100,'PBXNativeTarget',f'buildConfigurationList = {key(101)}; buildPhases = ({key(102)}, {key(103)}, {key(104)}); buildRules = (); dependencies = ({key(105)}); name = SmokeTests; productName = SmokeTests; productReference = {key(106)}; productType = "com.apple.product-type.bundle.ui-testing";')
extra += obj(101,'XCConfigurationList',f'buildConfigurations = ({key(107)}, {key(108)}); defaultConfigurationIsVisible = 0; defaultConfigurationName = Debug;')
for i,phase,files in [(102,'Sources',key(109)),(103,'Resources',''),(104,'Frameworks','')]:
    extra += obj(i,'PBX'+phase+'BuildPhase',f'buildActionMask = 2147483647; files = ({files}); runOnlyForDeploymentPostprocessing = 0;')
extra += obj(105,'PBXTargetDependency',f'target = {key(5)}; targetProxy = {key(110)};')
extra += obj(110,'PBXContainerItemProxy',f'containerPortal = {key(1)}; proxyType = 1; remoteGlobalIDString = {key(5)}; remoteInfo = VRFlow;')
extra += obj(106,'PBXFileReference','explicitFileType = wrapper.cfbundle; includeInIndex = 0; path = SmokeTests.xctest; sourceTree = BUILT_PRODUCTS_DIR;')
for i,name in [(107,'Debug'),(108,'Release')]:
    extra += obj(i,'XCBuildConfiguration','buildSettings = { PRODUCT_NAME = SmokeTests; PRODUCT_BUNDLE_IDENTIFIER = com.zjt485.vrflow.SmokeTests; GENERATE_INFOPLIST_FILE = YES; TARGETED_DEVICE_FAMILY = 1; TEST_TARGET_NAME = VRFlow; }; name = '+name+';')
movies = [(116 + 2*i, path.name, 'file', 117 + 2*i)
          for i, path in enumerate(sorted(root.glob("*.mp4")))
          if path.name in ("desk.mp4", "group.mp4", "hall.mp4")]
for i,path,kind,b in [(111,'SmokeTests.swift','sourcecode.swift',109),(112,'stereo.mp4','file',113),(114,'wide.mp4','file',115)] + movies:
    extra += obj(i,'PBXFileReference',f'lastKnownFileType = {kind}; path = {path}; sourceTree = "<group>";')
    extra += obj(b,'PBXBuildFile',f'fileRef = {key(i)};')
def replace(find, value):
    global s
    assert s.count(find)==1,find
    s=s.replace(find,value)
replace('  objects = {','  objects = {\n'+extra)
replace('targets = ('+key(5)+')','targets = ('+key(5)+', '+key(100)+')')
for first,add in [(6,[111,112,114] + [m[0] for m in movies]),(7,[106])]:
    token='children = ('+key(first)
    replace(token, token+', '+', '.join(map(key,add)))
token=key(11)+' = { isa = PBXResourcesBuildPhase; buildActionMask = 2147483647; files = ('
replace(token,token+', '.join(map(key,[113,115]+[m[3] for m in movies])))
pbx.write_text(s)
def ref(i,file,name):
    return f'<BuildableReference BuildableIdentifier="primary" BlueprintIdentifier="{key(i)}" BuildableName="{file}" BlueprintName="{name}" ReferencedContainer="container:VRFlow.xcodeproj"/>'
a=ref(5,'VRFlow.app','VRFlow')
b=ref(100,'SmokeTests.xctest','SmokeTests')
schemes = project/'xcshareddata/xcschemes'
schemes.mkdir(exist_ok=True, parents=True)
(schemes/'Smoke.xcscheme').write_text(f'''<?xml version="1.0" encoding="UTF-8"?>
<Scheme version="1.7" LastUpgradeVersion="1640">
<BuildAction parallelizeBuildables="YES" buildImplicitDependencies="YES">
<BuildActionEntries>
<BuildActionEntry buildForTesting="YES" buildForRunning="YES" buildForProfiling="NO" buildForArchiving="NO" buildForAnalyzing="NO">{a}</BuildActionEntry>
<BuildActionEntry buildForTesting="YES" buildForRunning="NO" buildForProfiling="NO" buildForArchiving="NO" buildForAnalyzing="NO">{b}</BuildActionEntry>
</BuildActionEntries></BuildAction>
<TestAction buildConfiguration="Debug" selectedDebuggerIdentifier="Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier="Xcode.DebuggerFoundation.Launcher.LLDB" shouldUseLaunchSchemeArgsEnv="YES">
<Testables><TestableReference skipped="NO">{b}</TestableReference></Testables>
<MacroExpansion>{a}</MacroExpansion></TestAction>
<LaunchAction buildConfiguration="Debug"><BuildableProductRunnable runnableDebuggingMode="0">{a}</BuildableProductRunnable></LaunchAction>
</Scheme>''')
