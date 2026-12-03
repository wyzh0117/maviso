export function verifyModelLedgerEvidence(input:unknown):{status:'verified';formalLiveRequests:number;invalidKeyRequests:number;generationRaceRequests:number};
export function verifyGenerationRaceEvidence(input:unknown):{status:'verified';generationRaceRequests:number};
export function verifyReleaseEvidence(input:unknown):{tag:string;sourceCommit:string;acceptanceRunId:number;archiveSHA256:string};
export type LocalFrozenCandidateVerificationOptions={
 /** Git repository used to independently check the frozen commit/tree/blob bytes. */
 repository?:string;
 /** Test-only trust injection. The CLI always reads UpdateTrust.swift. */
 trust?:{keyID:string;publicKeyBase64:string};
 /** Test-only blob reader; defaults to git cat-file in repository. */
 readBlob?:(oid:string)=>Buffer;
};
export type LocalFrozenCandidateVerification={
 status:'verified';mode:'local-frozen-candidate';tag:string;sourceCommit:string;sourceTree:string;
 sourceSnapshotSHA256:string;localRunId:string;appSHA256:string;archiveSHA256:string;
 scenarioCount:number;evidenceSHA256:Record<string,string>;
};
export function verifyLocalFrozenCandidateEvidence(input:unknown,options?:LocalFrozenCandidateVerificationOptions):LocalFrozenCandidateVerification;
export function verifyLocalFrozenCandidate(packetPath:string,evidenceDirectory:string,options?:LocalFrozenCandidateVerificationOptions):Promise<LocalFrozenCandidateVerification>;
