"""Execute pinned public swap() against a small Qwen2 architecture, count real cache.
This tests the exact post-load replacement mechanism, not pretrained quality.
"""
import argparse
import json
import sys
from pathlib import Path
from prepare import DEFAULT_CACHE

HERE = Path(__file__).resolve().parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--cache-dir", type=Path, default=DEFAULT_CACHE)
parser.add_argument("--output", type=Path, default=HERE / "rerun_swap_results.json")
args = parser.parse_args()
sys.path.insert(0, str(args.cache_dir / "holo-llm-hrr-attention"))
import torch, transformers
from transformers import Qwen2Config, Qwen2ForCausalLM
from hrr_swap import swap

torch.set_num_threads(1);torch.manual_seed(0)
model=Qwen2ForCausalLM(Qwen2Config(vocab_size=100,hidden_size=64,intermediate_size=128,
 num_hidden_layers=3,num_attention_heads=4,num_key_value_heads=2,head_dim=16)).eval()

def stats(cache):
 if cache is None:return {'bytes':0,'sequence_length':0,'layers':[]}
 rows=[]
 for layer in cache.layers:
  arrays=[getattr(layer,name,None) for name in ['keys','values']]
  rows.append([list(a.shape) if isinstance(a,torch.Tensor) else None for a in arrays])
 return {'bytes':sum(a.numel()*a.element_size() for layer in cache.layers
                     for a in [getattr(layer,'keys',None),getattr(layer,'values',None)] if isinstance(a,torch.Tensor)),
         'sequence_length':cache.get_seq_length(),'layers':rows}
with torch.no_grad():
 before=stats(model(torch.arange(64).reshape(1,-1),use_cache=True).past_key_values)
 projections=[(b.self_attn.q_proj,b.self_attn.k_proj,b.self_attn.v_proj,b.self_attn.o_proj) for b in model.model.layers]
 replaced=swap(model)
 assert len(replaced)==3
 preserved=all(tuple([b.self_attn.q_proj,b.self_attn.k_proj,b.self_attn.v_proj,b.self_attn.o_proj])==old for b,old in zip(model.model.layers,projections))
 rows=[]
 for t in [8,64,256]:
  out=model((torch.arange(t)%100).reshape(1,-1),use_cache=True)
  rows.append({'tokens':t,'cache':stats(out.past_key_values),'logits_finite':bool(torch.isfinite(out.logits).all())})
 prefix=torch.arange(8).reshape(1,-1)
 first=model(prefix,use_cache=True)
 next_one=model(torch.tensor([[8]]),past_key_values=first.past_key_values,use_cache=True)
 full=model(torch.arange(9).reshape(1,-1),use_cache=True)
 difference=float((next_one.logits[0,-1]-full.logits[0,-1]).abs().max())
 result={'repo':'staccs/holo-llm-hrr-attention','revision':'74f9e6d2ccc5d87a4208f50c87f15701ce161089',
         'transformers':transformers.__version__,'torch':torch.__version__,'baseline':before,
         'replacement_module':type(replaced[0]).__name__,'replaced_layers':len(replaced),
         'all_pretrained_projection_objects_preserved':preserved,'after_swap':rows,
         'incremental_vs_full_prefix_max_logit_error':difference,
         'scope':'Exact published swap code applied to small same-Qwen2 architecture. Uses random weights for cache accounting, not a quality claim. Current wrapper ignores cache and does not carry recurrent state across calls; nonzero incremental-vs-prefix error verifies generic cached decode loses history.'}
 assert before['bytes']>0 and all(r['cache']['bytes']==0 for r in rows)
 assert preserved and all(r['logits_finite'] for r in rows)
 assert difference>1e-4, 'the published wrapper unexpectedly gained carried-state decode'
 args.output.parent.mkdir(parents=True, exist_ok=True)
 args.output.write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result,indent=2))

