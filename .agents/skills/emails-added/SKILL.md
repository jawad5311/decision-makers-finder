---
name: emails-added
description: Mark YTGE decision-makers' emails collected after email research. Use for "emails added", "emails collected", or requests to queue email verification for a YouTube channel in Google Sheets and GoHighLevel.
---

# Emails added

Run after email research and CRM contact sync. Input is one YouTube @handle URL or /channel/ID URL matching the sheet. Ask for it if absent. This adds status--email-collected to individual contacts and their Sheet1 rows. It does not verify or copy addresses. GHL handles verification when the tag is added. Never remove and re-add a tag. A previously tagged contact may need separate re-verification if its email changed.

Use functions.exec with the absolute path to this installed SKILL.md. Read the javascript block below and run it with the following invocation (replace path and channel). Use true only for an explicit emails-added run. For review or testing leave false. Requires the connected Google Drive Sheets API, Windows PowerShell and Python 3.10+. Only authentication and the GHL location credential are external. No browser fallback without permission.

```js
const path="C:/Users/jawad/.agents/skills/emails-added/SKILL.md"
const channel="https://www.youtube.com/@example", apply=false
const file=await tools.exec_command({cmd:"Get-Content -Raw -LiteralPath '"+path.replaceAll("'","''")+"'",max_output_tokens:12000})
const run=eval(file.output.split("`".repeat(3)+"javascript")[1].split("```")[0])
text(await run(channel,apply,path))
```

Report counts and row exceptions. Missing IDs require CRM sync first. Missing or different emails require research or sync. If partial, resolve the issue and rerun. Never independently retry an uncertain write without a fresh read. A verified tag is no proof of workflow enrollment or deliverability.

```javascript
(async (channel,apply,path)=>{
  const spreadsheet_id="1er1rKJOd1WUWPTCs_pd_a0qK4E48rBIKHrrnervKd_Y"
  const tag="status--email-collected"
  function key(value){
    const s=String(value||"").trim()
    const m=s.match(/^(?:(?:https?:\/\/)?(?:(?:www|m)\.)?youtube\.com\/)?(@[^\s/?#]+|channel\/[\w-]+)(?:[/?#].*)?$/i)
    if(!m)return ""
    return m[1][0]==="@"?decodeURIComponent(m[1]).toLowerCase():m[1]
  }
  const target=key(channel)
  if(!target)throw Error("Provide a valid channel URL")
  async function read(range){
    const r=await tools.mcp__codex_apps__google_drive_get_spreadsheet_range({
      spreadsheet_id,sheet_name:"Sheet1",range,value_render_option:"FORMULA"})
    if(r.isError||!r.structuredContent)throw Error("Sheet read failed")
    return r.structuredContent.values||[]
  }
  async function scan(){
    const [h]=await read("A1:AC1")
    if(h[2]!=="eMail"||h[9]!=="YouTube Channel Link"||h[27]!=="Tags"||h[28]!=="GHL Contact ID")
      throw Error("Unexpected sheet layout")
    const links=await read("J2:J")
    const rows=[]
    for(const [i,[link]] of links.entries()){
      if(key(link)!==target)continue
      const n=i+2
      const [r]=await read("C"+n+":AC"+n)
      if(!r||key(r[7])!==target)throw Error("Channel changed during read")
      const raw=String(r[25]||"")
      const tags=raw.toLowerCase().split(/[,;\n]/).map(t=>t.trim())
      rows.push({n,raw,tags,id:String(r[26]||"").trim(),email:String(r[0]||"").trim().toLowerCase()})
    }
    return rows
  }
  const rows=await scan()
  if(!rows.length)throw Error("No matching channel rows. Check the exact sheet URL for the channel.")
  const result={mode:apply?"apply":"preview",matched:rows.length,tagsConfirmed:0,planned:0,unchanged:0,exceptions:[]}
  for(const row of rows){
    const {n,id,tags,raw,email}=row
    const skip=reason=>result.exceptions.push({row:n,reason})
    if(tags.includes("business")&&!tags.includes("individual")){result.business=(result.business||0)+1;continue}
    if(!tags.includes("individual")||tags.includes("business")||raw.startsWith("=")){skip("Check individual tag");continue}
    if(!/^[a-zA-Z0-9]{20}$/.test(id)||rows.filter(r=>r.id===id).length!==1){skip("Missing, invalid or duplicate CRM ID");continue}
    if(!email||email.startsWith("=")){skip("Missing or formula email");continue}
    async function crm(write){
      if(write&&!/^[a-f0-9]{64}$/.test(write))throw Error("Invalid CRM check")
      const cmd="python -c \"import sys,pathlib; s=pathlib.Path(sys.argv[1]).read_text(encoding='utf-8'); exec(s.split(chr(96)*3+'python'+chr(10))[1].split(chr(96)*3)[0])\" '"+path.replaceAll("'","''")+"' "+id+" "+(write||"preview")
      const out=await tools.exec_command({cmd,yield_time_ms:30000})
      if(out.exit_code!==0)throw Error("CRM request failed or uncertain at row "+n+"; preview before retry")
      return JSON.parse(out.output)
    }
    const before=await crm(false)
    if(key(before.link)!==target||!before.individual){skip("CRM channel or individual mismatch");continue}
    if(before.email!==email){skip("CRM email missing or different");continue}
    if(before.tagged&&tags.includes(tag)){result.unchanged++;continue}
    result.planned++
    if(!apply)continue
    const current=async()=>{
      const [r]=await read("C"+n+":AC"+n)
      if(!r||key(r[7])!==target||r[26]!==id||String(r[0]).trim().toLowerCase()!==email)
        throw Error("Row changed: "+n)
      return r[25]
    }
    if(await current()!==raw)throw Error("Tags changed at row "+n)
    if(!before.tagged){
      const after=await crm(before.check)
      if(!after.tagged)throw Error("CRM tag unconfirmed at row "+n)
    }
    if(!tags.includes(tag)){
      if(await current()!==raw)throw Error("Tags changed at row "+n)
      const value=raw.trimEnd()+", "+tag
      await tools.mcp__codex_apps__google_drive_batch_update_spreadsheet({
        spreadsheet_id,requests:[{updateCells:{start:{sheetId:0,rowIndex:n-1,columnIndex:27},
          rows:[{values:[{userEnteredValue:{stringValue:value}}]}],fields:"userEnteredValue"}}]})
      if(await current()!==value)throw Error("Sheet tag unconfirmed at row "+n)
    }
    result.tagsConfirmed++
  }
  return result
})
```

```python
import json,hashlib
from urllib.request import Request,urlopen
data=pathlib.Path("D:/Work/ChatGPT-Work/data")
token=(data/"api-token-ghl-for-contact-uploading.txt").read_text(encoding="utf-8-sig").strip()
loc=(data/"ghl-ytge-location-id.txt").read_text(encoding="utf-8-sig").strip()
cid,mode=sys.argv[2:]
tag="status--email-collected"
def request(add=False):
    url="https://services.leadconnectorhq.com/contacts/"+cid+("/tags" if add else "")
    headers={"Authorization":"Bearer "+token,"Version":"2021-07-28","Content-Type":"application/json","User-Agent":"Mozilla/5.0"}
    body=json.dumps({"tags":[tag]}).encode() if add else None
    with urlopen(Request(url,body,headers),timeout=8) as res:
        if not add:return json.load(res)["contact"]
def inspect():
    c=request()
    if c["id"]!=cid or c["locationId"]!=loc:raise ValueError("Wrong contact")
    tags={t.lower() for t in c.get("tags",[])}
    link=next((f.get("value") for f in c.get("customFields",[]) if f["id"]=="tS1K577JEzA1lSBcjaMV"),"")
    info=dict(link=link,email=(c.get("email") or "").strip().lower(),individual="individual" in tags and "business" not in tags)
    info["check"]=hashlib.sha256(json.dumps(info).encode()).hexdigest()
    info["tagged"]=tag in tags
    return info
info=inspect()
if mode!="preview":
    if mode!=info["check"] or not info["individual"] or not info["email"]:raise ValueError("Contact changed")
    if not info["tagged"]:request(True)
    info=inspect()
    if info["check"]!=mode:raise ValueError("Contact changed")
print(json.dumps(info))
```

