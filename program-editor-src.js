/* Python editor for Exam Study Room. Bundled locally; no remote editor service. */
import {EditorState, Compartment, Prec} from "@codemirror/state";
import {EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, highlightSpecialChars, placeholder} from "@codemirror/view";
import {python} from "@codemirror/lang-python";
import {indentUnit, indentOnInput, syntaxHighlighting, defaultHighlightStyle, bracketMatching} from "@codemirror/language";
import {history, historyKeymap, defaultKeymap, indentMore, indentLess, undo, redo, toggleComment} from "@codemirror/commands";
import {closeBrackets, closeBracketsKeymap, insertBracket, autocompletion, completionKeymap, completionStatus, closeCompletion} from "@codemirror/autocomplete";

const spaces = "    ";
function tab(view) {
  const {state} = view;
  if (state.readOnly) return false;
  if (state.selection.ranges.some(r => !r.empty)) return indentMore(view);
  view.dispatch(state.update(state.replaceSelection(spaces), {userEvent:"input.indent", scrollIntoView:true}));
  return true;
}
const theme = EditorView.theme({
  "&": {backgroundColor:"#fff", color:"#19253c", fontSize:"16px", borderRadius:"10px", overflow:"hidden"},
  "&.cm-focused": {outline:"2px solid #94b0ff", outlineOffset:"-2px"},
  ".cm-scroller": {fontFamily:"ui-monospace, SFMono-Regular, Consolas, monospace", lineHeight:"1.6", minHeight:"230px", maxHeight:"65vh", overflow:"auto"},
  ".cm-content": {padding:"10px 0", minHeight:"230px", caretColor:"#345bec"},
  ".cm-line": {padding:"0 10px"},
  ".cm-gutters": {backgroundColor:"#f4f6fb", color:"#75839b", borderRight:"1px solid #e1e7f0"},
  ".cm-activeLine": {backgroundColor:"#eef3ff"},
  ".cm-activeLineGutter": {backgroundColor:"#e2eaff", color:"#345bec"},
  ".cm-matchingBracket": {backgroundColor:"#dcfce7", outline:"1px solid #61ba85"},
  ".cm-tooltip": {maxWidth:"min(320px, 85vw)"}
});

export function mountPythonEditor(textarea, host, tools) {
  const compartment = new Compartment();
  const initialFocus = document.activeElement === textarea;
  const start = textarea.selectionStart ?? 0, end = textarea.selectionEnd ?? start;
  const mode = ro => [EditorState.readOnly.of(ro), EditorView.editable.of(!ro)];
  const view = new EditorView({
    parent: host,
    state: EditorState.create({
      doc: textarea.value,
      selection:{anchor:start,head:end},
      extensions: [
        python(), lineNumbers(), highlightActiveLine(), highlightActiveLineGutter(),
        highlightSpecialChars(), drawSelection(), history(), indentUnit.of(spaces),
        EditorState.tabSize.of(4), indentOnInput(), bracketMatching(), closeBrackets(),
        syntaxHighlighting(defaultHighlightStyle), EditorView.lineWrapping,
        placeholder("# 在这里写代码"), autocompletion({activateOnTyping:false}),
        Prec.highest(keymap.of([{key:"Tab",run:tab,shift:indentLess},{key:"Escape",run:view=>{if(completionStatus(view.state))return closeCompletion(view);view.setTabFocusMode(2000);return true;}}])),
        keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...completionKeymap]),
        compartment.of(mode(textarea.readOnly)), theme,
        EditorView.contentAttributes.of({"aria-label":"Python 3 代码",spellcheck:"false",autocorrect:"off",autocapitalize:"off"}),
        EditorState.transactionFilter.of(tr => tr.docChanged && tr.newDoc.length > 16000 ? [] : tr),
        EditorView.updateListener.of(update => {
          if (!update.docChanged) return;
          textarea.value=update.state.doc.toString();
          textarea.dispatchEvent(new Event("input",{bubbles:true}));
        })
      ]
    })
  });
  textarea.hidden=true; host.hidden=false; if(tools)tools.hidden=false;
  if(initialFocus) view.focus();
  const onPointer = e => { if(e.target.closest("button[data-edit]")) e.preventDefault(); };
  const onClick = e => {
    const button=e.target.closest("button[data-edit]");
    if(!button || button.disabled || view.state.readOnly) return;
    const cmd=button.dataset.edit;
    const actions={indent:tab,outdent:indentLess,undo,redo,comment:toggleComment};
    if(actions[cmd]) actions[cmd](view);
    else if(["(","[","{","'","\""].includes(cmd)){
      const tr=insertBracket(view.state,cmd);
      if(tr) view.dispatch(tr);
      else view.dispatch(view.state.update(view.state.replaceSelection(cmd),{userEvent:"input.type",scrollIntoView:true}));
    } else if(cmd===":") view.dispatch(view.state.update(view.state.replaceSelection(cmd),{userEvent:"input.type",scrollIntoView:true}));
    view.focus();
  };
  tools?.addEventListener("pointerdown",onPointer);
  tools?.addEventListener("click",onClick);
  function setReadOnly(ro){
    view.dispatch({effects:compartment.reconfigure(mode(ro))});
    tools?.querySelectorAll("button").forEach(b=>b.disabled=ro);
  }
  return {setReadOnly,destroy(){tools?.removeEventListener("pointerdown",onPointer);tools?.removeEventListener("click",onClick);view.destroy();}};
}
