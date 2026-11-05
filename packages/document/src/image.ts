/** Identification only, NOT a full image decode or verification claim. */
export function imageFormat(data:Buffer):'png'|'jpg'|'gif'|'webp'|'bmp'|undefined {
 if(data.length>=24&&data.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))&&data.subarray(12,16).toString()==='IHDR')return 'png';
 if(data.length>=4&&data[0]===0xff&&data[1]===0xd8&&data[2]===0xff)return 'jpg';
 if(data.length>=10&&/^GIF8[79]a$/.test(data.subarray(0,6).toString()))return 'gif';
 if(data.length>=20&&data.subarray(0,4).toString()==='RIFF'&&data.subarray(8,12).toString()==='WEBP')return 'webp';
 if(data.length>=14&&data.subarray(0,2).toString()==='BM')return 'bmp';
 return undefined;
}
