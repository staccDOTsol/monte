import {createHash} from 'node:crypto'
import {expect,test} from 'bun:test'
import {Keypair} from '@solana/web3.js'
import {ORCA_WHIRLPOOL_PROGRAM,TOKEN_2022_PROGRAM} from '../src/config'
import {chooseRepair,positionStatus} from '../src/repair_flagship_position'
const [pool,manager,mint,other] = Array.from({length:4},()=>Keypair.generate().publicKey)
const account = (owner,data) => ({owner,data,lamports:1,executable:false,rentEpoch:0})
function fixture() {
 const p=Buffer.alloc(216), m=Buffer.alloc(82), a=Buffer.alloc(165)
 createHash('sha256').update('account:Position').digest().copy(p,0,0,8)
 pool.toBuffer().copy(p,8); mint.toBuffer().copy(p,40)
 m.writeBigUInt64LE(1n,36); m[45]=1
 mint.toBuffer().copy(a); manager.toBuffer().copy(a,32); a.writeBigUInt64LE(1n,64); a[108]=1
 return [account(ORCA_WHIRLPOOL_PROGRAM,p),account(TOKEN_2022_PROGRAM,m),account(TOKEN_2022_PROGRAM,a)]
}
test('a verified replacement makes a second run a no-op',()=>{
 const a=positionStatus(fixture(),pool,manager,mint)
 expect(a).toBe('live')
 expect(chooseRepair('absent',false,true,a)).toBe('adopt')
 expect(chooseRepair(a,false,true,a)).toBe('noop')
})
test('a restart reuses the journal rather than planning a second identity',()=>{
 expect(chooseRepair('absent',false,false,'absent')).toBe('plan')
 expect(chooseRepair('absent',false,true,'absent')).toBe('resume')
 expect(chooseRepair('absent',true,false,'absent')).toBe('blocked')
})
test('partial closure or unexpected custody fails closed',()=>{
 const a=fixture()
 expect(positionStatus([null,null,null],pool,manager,mint)).toBe('absent')
 expect(positionStatus([null,a[1],a[2]],pool,manager,mint)).toBe('invalid')
 expect(positionStatus(a,pool,other,mint)).toBe('invalid')
 expect(positionStatus(a,other,manager,mint)).toBe('invalid')
 a[2].data[108]=2
 expect(positionStatus(a,pool,manager,mint)).toBe('invalid')
})


