"""Independent review: execute the published trained tiny HRR weights incrementally.
No model training, no weight changes. CPU state/RSS measurements; fixed learned
positions wrap beyond 256, so long-stream rows prove finite bounded state only.
"""
import argparse
import json
import os
import subprocess
import sys
import time
from pathlib import Path
from prepare import DEFAULT_CACHE

HERE = Path(__file__).resolve().parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--cache-dir", type=Path, default=DEFAULT_CACHE)
parser.add_argument("--output", type=Path, default=HERE / "rerun_streaming_results.json")
args = parser.parse_args()
ROOT = args.cache_dir / "lecore-hrr-gpt2"
sys.path.insert(0, str(ROOT))
import torch
import torch.nn.functional as F
from gpt_hrr import build

torch.set_num_threads(1)
torch.manual_seed(0)
z = torch.load(ROOT / 'checkpoints/gpt_tiny_hrr.pt', map_location='cpu', weights_only=True)
vocab = z['vocab']
model = build(len(vocab)).eval()
model.load_state_dict(z['state_dict'], strict=True)

def new_state():
    return [(torch.zeros(1, a.inner.h, 1, a.inner.FR.shape[1]),
             torch.zeros(1, a.inner.h, 1, a.inner.FR.shape[1]),
             torch.zeros(1, a.inner.h, 1, a.inner.FR.shape[1])) for a in (b.attn for b in model.transformer.h)]

def nbytes(state):
    return sum(s.numel()*s.element_size() for trip in state for s in trip)

@torch.no_grad()
def step(token, pos, state):
    idx = torch.tensor([[token]])
    x = model.transformer.wte(idx) + model.transformer.wpe(torch.tensor([pos % 256]))
    x = model.transformer.drop(x)
    for li, block in enumerate(model.transformer.h):
        a = block.attn.inner
        q,k,v = a.qkv(block.ln_1(x)).split(x.shape[-1],dim=2)
        q,k,v = (t.view(1,1,a.h,a.dh).transpose(1,2) for t in (q,k,v))
        qr,qi=q@a.FR,q@a.FI;kr,ki=k@a.FR,k@a.FI;vr,vi=v@a.FR,v@a.FI
        e=kr*kr+ki*ki;e=e/(e.mean(-1,keepdim=True)+1e-6)
        gate=torch.exp(-F.softplus(a.theta).view(1,a.h,1,-1)-F.softplus(a.beta).view(1,a.h,1,-1)*e)
        sr,si,energy=state[li]
        sr=gate*sr+kr*vr-ki*vi;si=gate*si+kr*vi+ki*vr;energy=gate*energy+e
        state[li]=(sr,si,energy)
        denom=energy+1e-2
        real=(sr*qr+si*qi)/denom;imag=(si*qr-sr*qi)/denom
        value=real@a.IR+imag@a.II
        x=x+a.proj(value.transpose(1,2).reshape(1,1,-1))
        x=x+block.mlp(block.ln_2(x))
    return model.lm_head(model.transformer.ln_f(x))[0,0]

stoi={c:i for i,c in enumerate(vocab)}
text=(ROOT/'data/tinyshakespeare.txt').read_text()
ids=[stoi.get(c,0) for c in text[:256]]
state=new_state();errors=[]
with torch.no_grad():
    for pos,token in enumerate(ids[:64]):
        logits=step(token,pos,state)
        if pos in (0,7,31,63):
            full=model(torch.tensor([ids[:pos+1]]),use_cache=False).logits[0,-1]
            errors.append({'tokens':pos+1,'max_logit_error':float((full-logits).abs().max())})
assert max(x['max_logit_error'] for x in errors)<1e-4,errors
state=new_state();stream=[];t0=time.perf_counter();last=t0;last_n=0
initial_state_bytes=nbytes(state)
with torch.no_grad():
    for pos in range(16384):
        logits=step(ids[pos%len(ids)],pos,state)
        if pos+1 in (256,1024,4096,16384):
            assert torch.isfinite(logits).all()
            now=time.perf_counter()
            rss=int(subprocess.check_output(['ps','-o','rss=','-p',str(os.getpid())]).strip())*1024
            stream.append({'tokens':pos+1,'state_bytes':nbytes(state),'rss_bytes':rss,
                           'interval_ms_per_token':1000*(now-last)/(pos+1-last_n),
                           'state_finite':all(bool(torch.isfinite(s).all()) for trip in state for s in trip)})
            last,last_n=now,pos+1
assert all(row['state_finite'] and row['state_bytes']==initial_state_bytes for row in stream)
state=new_state();prompt='ROMEO:\n';prefix=[stoi.get(c,0) for c in prompt]
for pos,token in enumerate(prefix): logits=step(token,pos,state)
sample=prompt
for i in range(256):
    token=int(torch.multinomial(F.softmax(logits/0.8,-1),1))
    sample+=vocab[token]
    logits=step(token,len(prefix)+i,state)
results={'repo':'staccs/lecore-hrr-gpt2','revision':'b6d32598a859f14b023a39f18b60673fcb6ce737',
         'checkpoint':'checkpoints/gpt_tiny_hrr.pt','checkpoint_bytes':(ROOT/'checkpoints/gpt_tiny_hrr.pt').stat().st_size,
         'params':sum(p.numel() for p in model.parameters()),'torch':torch.__version__,'device':'cpu',
         'streaming_full_forward_parity':errors,'real_absorbed_stream':stream,'sample':sample,
         'scope':'Stateful decode reconstructed from published bench_footprint.py and the trained gpt_hrr shim. The checkpoint was trained with 256 positions; full-forward parity is tested at 1/8/32/64 characters. Beyond 256 positions wrap; no long-distance recall or quality claim. RSS excludes growing archive/history; the driver keeps a fixed input cycle plus current recurrent state.'}
args.output.parent.mkdir(parents=True, exist_ok=True)
args.output.write_text(json.dumps(results,indent=2)+'\n')
print(json.dumps(results,indent=2))

